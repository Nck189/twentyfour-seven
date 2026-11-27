import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { getServerSupabase } from "@/lib/supabase/server";
import type { BlockSetting } from "@/content/blocks";
import { addDays, localDate } from "@/lib/time";
import { PULSE, pilotFunnel, type Funnel, type Pulse } from "./funnel";
import { retention, type Cohort } from "./retention";

/** Emails allowed to see the retention dashboard (server env, comma-separated; never public). */
export function isAdminEmail(email: string | null | undefined): boolean {
  const list = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return !!email && list.includes(email.toLowerCase());
}

/** G3: cohorts from every account (service role), for an allowed signed-in admin only; else null. */
export async function loadRetention(now: Date): Promise<{ cohorts: Cohort[]; users: number } | null> {
  const { data } = await (await getServerSupabase()).auth.getUser();
  if (!isAdminEmail(data.user?.email)) return null;
  const db = adminClient();
  if (!db) return null;
  const since = new Date(now.getTime() - 120 * 86_400_000).toISOString();
  const profiles = await db.from("profiles").select("user_id, timezone, created_at").gte("created_at", since);
  if (profiles.error) return null;
  const tz = new Map(
    (profiles.data ?? []).map((p) => [p.user_id as string, (p.timezone as string) || "Asia/Bangkok"]),
  );
  const active = new Map<string, Set<string>>();
  // Page through events (at most 1000 rows per request).
  for (let from = 0; ; from += 1000) {
    const ev = await db
      .from("events")
      .select("user_id, at")
      .gte("at", since)
      .order("at")
      .range(from, from + 999);
    if (ev.error) return null;
    for (const e of ev.data ?? []) {
      const id = e.user_id as string;
      if (!tz.has(id)) continue;
      const set = active.get(id) ?? new Set<string>();
      set.add(localDate(new Date(e.at as string), tz.get(id)!));
      active.set(id, set);
    }
    if ((ev.data ?? []).length < 1000) break;
  }
  const users = (profiles.data ?? []).map((p) => ({
    id: p.user_id as string,
    signup: localDate(new Date(p.created_at as string), tz.get(p.user_id as string)!),
  }));
  return { cohorts: retention(users, active, localDate(now, "Asia/Bangkok")), users: users.length };
}

/** The invite-only switch and whether the admin's own link is unlimited; null unless an admin. */
export async function loadInviteAdmin(): Promise<{ on: boolean; unlimited: boolean } | null> {
  const { data } = await (await getServerSupabase()).auth.getUser();
  if (!isAdminEmail(data.user?.email) || !data.user) return null;
  const db = adminClient();
  if (!db) return null;
  const [cfg, link] = await Promise.all([
    db.from("app_config").select("value").eq("key", "invite_only").maybeSingle(),
    db.from("invite_links").select("quota").eq("user_id", data.user.id).maybeSingle(),
  ]);
  return {
    on: Boolean((cfg.data?.value as { on?: boolean } | undefined)?.on),
    unlimited: Boolean(link.data) && link.data?.quota === null,
  };
}

/** Every row of a table query, 1000 at a time (PostgREST's page size). */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await page(from, from + 999);
    if (r.error) throw r.error;
    out.push(...(r.data ?? []));
    if ((r.data ?? []).length < 1000) return out;
  }
}

/** Event types the funnel counts (the flexible tools and planning). */
export const FUNNEL_EVENTS = [
  "plan_as_usual",
  "appointment_added",
  "block_extended",
  "block_set_aside",
  "block_set_aside_undone",
  "block_tracked_set",
] as const;

/**
 * F: pilot health over the last `days` finished days (Bangkok dates; close enough for a pilot
 * dashboard), every account. Admin only; else null.
 */
export async function loadFunnel(now: Date, days = 14): Promise<Funnel | "error" | null> {
  const { data } = await (await getServerSupabase()).auth.getUser();
  if (!isAdminEmail(data.user?.email)) return null;
  const db = adminClient();
  if (!db) return null;
  const today = localDate(now, "Asia/Bangkok");
  const list = Array.from({ length: days }, (_, i) => addDays(today, i - days));
  const from = list[0]!;
  const last = list.at(-1)!;
  try {
    type Row = Record<string, unknown>;
    // Paged in a stable, unique order so no row is skipped or repeated (G7 EF S3).
    const [logs, wakes, nights, settings, events, modes] = await Promise.all([
      all<Row>((a, b) =>
        db
          .from("block_logs")
          .select("user_id, date, block, backfilled, started_at, first10_at, items_done")
          .gte("date", from)
          .lte("date", last)
          .order("id")
          .range(a, b),
      ),
      all<Row>((a, b) =>
        db
          .from("wake_events")
          .select("user_id, date, in_window, backfilled")
          .gte("date", from)
          .lte("date", last)
          .order("user_id")
          .order("date")
          .range(a, b),
      ),
      all<Row>((a, b) =>
        db
          .from("ticket_grants")
          .select("user_id, ref_date")
          .eq("reason", "night")
          .gte("ref_date", from)
          .lte("ref_date", last)
          .order("user_id")
          .order("ref_date")
          .range(a, b),
      ),
      all<Row>((a, b) => db.from("settings").select("user_id, blocks").order("user_id").range(a, b)),
      all<Row>((a, b) =>
        db
          .from("events")
          .select("user_id, type, at, payload")
          .in("type", [...FUNNEL_EVENTS, "pulse_forced"])
          .gte("at", `${from}T00:00:00+07:00`)
          .lt("at", `${today}T00:00:00+07:00`)
          .order("id")
          .range(a, b),
      ),
      all<Row>((a, b) =>
        db
          .from("day_plans")
          .select("user_id, date, mode")
          .neq("mode", "normal")
          .gte("date", from)
          .lte("date", last)
          .order("user_id")
          .order("date")
          .range(a, b),
      ),
    ]);
    const key = (r: Row, d = "date") => `${r.user_id as string}|${r[d] as string}`;
    const live = (r: Row) =>
      !r.backfilled &&
      !!(r.started_at || r.first10_at || (Array.isArray(r.items_done) && r.items_done.length));
    // Active, the farm's way (rule A): a live check-in or an anchor; Vacation/Sick days left out.
    const paused = new Set(modes.map((r) => key(r)));
    const wakeOk = new Set(wakes.filter((r) => r.in_window && !r.backfilled).map((r) => key(r)));
    const nightOk = new Set(nights.map((r) => key(r, "ref_date")));
    const liveKeys = new Set(logs.filter(live).map((r) => key(r)));
    const active = new Set([...wakeOk, ...nightOk, ...liveKeys].filter((k) => !paused.has(k)));
    const users: Record<string, Set<string>> = Object.fromEntries(FUNNEL_EVENTS.map((t) => [t, new Set()]));
    const pulse = new Map<string, Pulse>();
    for (const e of events) {
      if (e.type === "pulse_forced") {
        const a = (e.payload as { answer?: string } | null)?.answer;
        if (PULSE.includes(a as Pulse)) pulse.set(e.user_id as string, a as Pulse);
      } else users[e.type as string]?.add(e.user_id as string);
    }
    return pilotFunnel({
      days: list,
      active,
      wakeInWindow: wakeOk,
      nightTicket: nightOk,
      checkIns: new Set(logs.filter(live).map((r) => `${key(r)}|${r.block as string}`)),
      settings: new Map(settings.map((r) => [r.user_id as string, r.blocks as BlockSetting[]])),
      users,
      pulse: [...pulse.values()],
    });
  } catch (e) {
    // Say so on the page rather than leaving the section out (G7 EF S3); the cause goes to the
    // server log (Vercel), never to the page.
    // eslint-disable-next-line no-console
    console.error("pilot funnel failed", e);
    return "error";
  }
}
