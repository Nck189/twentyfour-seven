"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase, getUserCached } from "@/lib/supabase/client";
import { DEFAULT_PUSH_PREFS, PUSH_MODES, type PushMode, type PushPrefs } from "./schedule";

/**
 * This device's notification state (M11):
 * - "unsupported": no Web Push here.
 * - "install": iPhone/iPad Safari tab — push needs the Home Screen app (iOS 16.4+).
 * - "off": not configured on the server yet (no VAPID public key in this build).
 * - "ask": can be turned on (permission is asked only after the user's tap).
 * - "on": subscribed. "blocked": the user said no in the browser/OS settings.
 */
export type PushState = "unsupported" | "install" | "off" | "ask" | "on" | "blocked";

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIosTab(): boolean {
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

async function currentState(): Promise<PushState> {
  if (typeof window === "undefined") return "unsupported";
  if (isIosTab()) return "install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return "unsupported";
  if (!VAPID) return "off";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "ask";
}

type ProfilePush = {
  push_block_start: boolean;
  push_first10: boolean;
  /** Before the Block Clock migration these two are missing: the defaults apply. */
  push_ending?: boolean;
  push_mode?: string;
  /** Before the booking-notify migration this is missing: on by default. */
  push_booking?: boolean;
  push_wake: boolean;
  push_night: boolean;
  push_quiet_start: string | null;
  push_quiet_end: string | null;
};
const PUSH_COLUMNS =
  "push_block_start, push_first10, push_wake, push_night, push_quiet_start, push_quiet_end";
const toPrefs = (p: ProfilePush | null): PushPrefs =>
  p
    ? {
        block_start: p.push_block_start,
        first10: p.push_first10,
        ending: p.push_ending ?? true,
        mode: (PUSH_MODES as readonly string[]).includes(p.push_mode ?? "")
          ? (p.push_mode as PushMode)
          : "balanced",
        wake: p.push_wake,
        night: p.push_night,
        booking: p.push_booking ?? true,
        quietStart: p.push_quiet_start,
        quietEnd: p.push_quiet_end,
      }
    : DEFAULT_PUSH_PREFS;

export function usePush() {
  const client = getSupabase();
  const [state, setState] = useState<PushState | null>(null);
  const [prefs, setPrefs] = useState<PushPrefs | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [s, p] = await Promise.all([
        currentState().catch(() => "unsupported" as const),
        client
          .from("profiles")
          .select(`${PUSH_COLUMNS}, push_ending, push_mode, push_booking`)
          .maybeSingle()
          // Before the booking-notify migration: without its switch.
          .then(async (r) =>
            r.error?.code === "42703"
              ? await client.from("profiles").select(`${PUSH_COLUMNS}, push_ending, push_mode`).maybeSingle()
              : r,
          )
          // Before the Block Clock migration: the old switches only.
          .then(async (r) =>
            r.error?.code === "42703" ? await client.from("profiles").select(PUSH_COLUMNS).maybeSingle() : r,
          ),
      ]);
      if (cancelled) return;
      setState(s);
      setPrefs(p.error ? DEFAULT_PUSH_PREFS : toPrefs(p.data as ProfilePush | null));
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  /** Call only from a user tap (iOS requires it for the permission prompt). */
  const turnOn = useCallback(async (): Promise<PushState> => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        const s = perm === "denied" ? "blocked" : "ask";
        setState(s);
        return s;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) }));
      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const r = await client.rpc("save_push_subscription", {
        p_endpoint: json.endpoint ?? sub.endpoint,
        p_p256dh: json.keys?.p256dh ?? "",
        p_auth: json.keys?.auth ?? "",
      });
      const s = r.error ? "ask" : "on";
      setState(s);
      return s;
    } catch {
      setState("ask");
      return "ask";
    }
  }, [client]);

  const turnOff = useCallback(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await client.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe().catch(() => false);
    }
    // Every meaningful action leaves an events row (CLAUDE.md; G7 R-M11-10).
    const { data: auth } = await getUserCached();
    if (auth.user)
      await client.from("events").insert({ user_id: auth.user.id, type: "push_turned_off", payload: {} });
    setState("ask");
  }, [client]);

  const savePrefs = useCallback(
    async (next: PushPrefs): Promise<boolean> => {
      const { data: auth } = await getUserCached();
      if (!auth.user) return false;
      const base = {
        push_block_start: next.block_start,
        push_first10: next.first10,
        push_wake: next.wake,
        push_night: next.night,
        push_quiet_start: next.quietStart,
        push_quiet_end: next.quietEnd,
      };
      let saved = next;
      let r = await client
        .from("profiles")
        .update({ ...base, push_ending: next.ending, push_mode: next.mode, push_booking: next.booking })
        .eq("user_id", auth.user.id);
      // Before the booking-notify migration: everything else saves; the requests switch can't yet.
      if (r.error?.code === "PGRST204" || r.error?.code === "42703") {
        const older = await client
          .from("profiles")
          .update({ ...base, push_ending: next.ending, push_mode: next.mode })
          .eq("user_id", auth.user.id);
        if (!older.error) {
          const prev = prefs ?? DEFAULT_PUSH_PREFS;
          saved = { ...next, booking: prev.booking };
          setPrefs(saved);
          // Every saved change leaves an events row, this path too (G7 BOOK-4).
          await client.from("events").insert({
            user_id: auth.user.id,
            type: "push_prefs_changed",
            payload: { ...saved },
          });
          return next.booking === prev.booking;
        }
        r = older;
      }
      // Before the Block Clock migration: the older switches still save; the mode and "time left"
      // can't yet, so they stay as they were instead of looking saved (G7 NOTI R2 S4-3).
      if (r.error?.code === "PGRST204" || r.error?.code === "42703") {
        r = await client.from("profiles").update(base).eq("user_id", auth.user.id);
        const prev = prefs ?? DEFAULT_PUSH_PREFS;
        saved = { ...next, mode: prev.mode, ending: prev.ending, booking: prev.booking };
        if (
          !r.error &&
          (next.mode !== prev.mode || next.ending !== prev.ending || next.booking !== prev.booking)
        ) {
          setPrefs(saved);
          return false;
        }
      }
      if (!r.error) {
        setPrefs(saved);
        await client.from("events").insert({
          user_id: auth.user.id,
          type: "push_prefs_changed",
          payload: { ...saved },
        });
      }
      return !r.error;
    },
    [client, prefs],
  );

  return { state, prefs, turnOn, turnOff, savePrefs };
}
