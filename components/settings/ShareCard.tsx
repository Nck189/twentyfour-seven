"use client";

import { useLocale, useTranslations } from "next-intl";
import { SpotArt } from "@/components/art/Spots";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { freeDaysFromContext } from "@/lib/share/compute";
import { slotFits, slotsText, type DayFree } from "@/lib/share/freebusy";
import { getSupabase } from "@/lib/supabase/client";
import { SITE_HOST, siteUrl } from "@/content/site";
import { textPicture as slotsImage } from "@/lib/share/picture";
import { loadDayContext } from "@/lib/today/loadContext";
import { REQUESTS_CHANGED } from "@/lib/share/usePendingRequests";

type Request = {
  id: string;
  day: string;
  start_at: string;
  end_at: string;
  name: string;
  note: string;
  status: "pending" | "accepted" | "declined";
};

/**
 * More → Share my free time (M12, SPEC §9): a private link (free/busy only, the next 2 weeks),
 * "Copy free times" as text or an image for LINE, and the requests inbox (accept → a fixed event in
 * that day's plan; decline). The link can be replaced or turned off; the old one stops working.
 */
export function ShareCard() {
  const t = useTranslations("share");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState<Request[] | null>(null);
  const [answered, setAnswered] = useState<Request[]>([]);
  // Loaded up front so Copy / Share run inside the tap (iOS drops the gesture across a network
  // wait; G7 R-M12-5), and inbox times use the profile timezone from the start (R-M12-9).
  const [days, setDays] = useState<DayFree[] | null>(null);
  const [tz, setTz] = useState<string | null>(null);
  const [image, setImage] = useState<File | null>(null);
  /** When the inbox was loaded (whether a request's time has passed). */
  const [now, setNow] = useState(0);
  /** The first load finished (even if part of it failed). */
  const [loaded, setLoaded] = useState(false);

  const [inboxFailed, setInboxFailed] = useState(false);
  // A notification's tap opens /more/sharing#requests: once the inbox has loaded (after the
  // browser's own fragment scroll), bring it into view (G7 BOOK-3).
  const scrolledToInbox = useRef(false);
  useEffect(() => {
    if (!pending || scrolledToInbox.current || window.location.hash !== "#requests") return;
    scrolledToInbox.current = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById("requests")
      ?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [pending]);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let cancelled = false;
    const db = getSupabase();
    // Each part on its own: a slow or failed part never holds up the others, and the link button
    // only waits for the link (it'd otherwise overwrite a link made meanwhile; CI R2-4).
    void (async () => {
      try {
        const link = await db.from("share_links").select("token").maybeSingle();
        if (!cancelled && !link.error)
          setUrl(link.data ? `${window.location.origin}/share/${link.data.token}` : null);
      } catch {
        // offline: the button still works
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    void (async () => {
      try {
        const [open, done] = await Promise.all([
          // Every pending request (spam can't push a real one out of view; R-M12-8).
          db
            .from("booking_requests")
            .select("id, day, start_at, end_at, name, note, status")
            .eq("status", "pending")
            .order("start_at"),
          db
            .from("booking_requests")
            .select("id, day, start_at, end_at, name, note, status")
            .neq("status", "pending")
            .order("answered_at", { ascending: false })
            .limit(5),
        ]);
        if (cancelled) return;
        setNow(Date.now());
        if (open.error) throw open.error;
        setPending(open.data as Request[]);
        if (!done.error) setAnswered(done.data as Request[]);
        setInboxFailed(false);
      } catch {
        // Said so, with Try again: never "Requests (0)" as if nobody asked (M14 states audit).
        if (!cancelled) setInboxFailed(true);
      }
    })();
    void (async () => {
      try {
        const { ctx } = await loadDayContext(db, -2, 15);
        if (cancelled) return;
        setTz(ctx.timezone);
        setDays(freeDaysFromContext(ctx, new Date()));
      } catch {
        // Copy / Picture stay disabled; Accept stays hidden (R2-2)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const zone = tz ?? "Asia/Bangkok";
  const time = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }),
    [locale, zone],
  );
  const dayLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }),
    [locale],
  );
  const text = useMemo(
    () =>
      days && tz
        ? slotsText(days, {
            title: t("copyTitleTz", { tz }),
            none: t("none"),
            day: (d) => dayLabel.format(new Date(`${d}T00:00:00Z`)),
            time: (d) => time.format(d),
          })
        : null,
    [days, tz, t, dayLabel, time],
  );
  // The picture is drawn ahead of the tap too.
  useEffect(() => {
    let cancelled = false;
    if (!text) return;
    // With a link on, the QR opens it so a friend can ask for a time; else it opens the app.
    const footer = url
      ? { url, caption: t("pictureAsk"), host: SITE_HOST }
      : { url: siteUrl("/", "free"), caption: t("pictureApp"), host: SITE_HOST };
    void slotsImage(text, footer)
      .then((blob) => {
        if (!cancelled) setImage(new File([blob], "free-times.png", { type: "image/png" }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [text, url, t]);

  const run = async (fn: () => Promise<string>, fail = t("failed")) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ kind: "ok", text: await fn() });
    } catch {
      setMsg({ kind: "error", text: fail });
    } finally {
      setBusy(false);
    }
  };
  /** Starts the clipboard / share call synchronously inside the tap, then reports. */
  const report = (p: Promise<unknown>, ok: string, fail: string) => {
    setMsg(null);
    p.then(
      () => setMsg({ kind: "ok", text: ok }),
      (e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return; // closed the share sheet
        setMsg({ kind: "error", text: fail });
      },
    );
  };
  const link = (rotate: boolean) =>
    run(async () => {
      const r = await getSupabase().rpc("share_link", { p_rotate: rotate });
      if (r.error || typeof r.data !== "string") throw r.error;
      setUrl(`${window.location.origin}/share/${r.data}`);
      return rotate ? t("rotated") : t("linkReady");
    });
  const answer = (r: Request, accept: boolean) =>
    run(async () => {
      const x = await getSupabase().rpc("answer_booking", { p_id: r.id, p_accept: accept });
      if (x.error) throw x.error;
      reload();
      window.dispatchEvent(new Event(REQUESTS_CHANGED));
      return accept ? t("accepted", { name: r.name }) : t("declined", { name: r.name });
    });
  /** Why a pending request can't be accepted any more (it would re-flow the day; R-M12-4/-7). */
  const blocked = (r: Request): "past" | "notFree" | null => {
    const s = new Date(r.start_at);
    const e = new Date(r.end_at);
    if (e.getTime() <= now) return "past";
    if (s.getTime() > now && days && !slotFits(days, s, e)) return "notFree";
    return null;
  };

  return (
    <section
      id="share"
      aria-labelledby="share-title"
      className="mx-4 mb-3 rounded-[var(--radius-lg)] bg-surface p-4 lg:mx-6"
    >
      <h2 id="share-title" className="mb-1 text-lg font-bold">
        {t("cardTitle")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("cardHint")}</p>

      {!url ? (
        // Waits for the first load, which would otherwise overwrite a link made meanwhile.
        <Button variant="secondary" disabled={busy || !loaded} onClick={() => link(false)}>
          {t("getLink")}
        </Button>
      ) : (
        <>
          <input
            readOnly
            aria-label={t("linkLabel")}
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            className="mb-2 min-h-11 w-full rounded-xl bg-surface-2 px-3 text-sm"
          />
          <div className="mb-2 flex flex-wrap gap-2">
            <Button onClick={() => report(copyText(url), t("copied"), t("copyFailed"))}>
              {t("copyLink")}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => link(true)}>
              {t("newLink")}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const r = await getSupabase().rpc("share_link_off");
                  if (r.error) throw r.error;
                  setUrl(null);
                  return t("stopped");
                })
              }
            >
              {t("stop")}
            </Button>
          </div>
        </>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={!text}
          onClick={() => text && report(copyText(text), t("copiedSlots"), t("copyFailed"))}
        >
          {t("copySlots")}
        </Button>
        <Button
          variant="secondary"
          disabled={!image}
          onClick={() => {
            if (!image) return;
            if (navigator.canShare?.({ files: [image] }))
              report(navigator.share({ files: [image] }), t("imageReady"), t("failed"));
            else {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(image);
              a.download = image.name;
              a.click();
              // WebKit can drop a download whose URL is already revoked (as ExportCard; R-M14-15).
              setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
              setMsg({ kind: "ok", text: t("imageReady") });
            }
          }}
        >
          {t("slotsImage")}
        </Button>
      </div>
      {/* The picture leads to her live link while one is on: say so before she posts it (G7 R-A-2). */}
      {url && <p className="mt-2 text-xs text-muted">{t("pictureHasLink")}</p>}
      {msg && (
        <p
          role={msg.kind === "error" ? "alert" : "status"}
          className={`mt-2 text-sm font-bold ${msg.kind === "error" ? "text-accent" : "text-primary"}`}
        >
          {msg.text}
        </p>
      )}

      {inboxFailed && !pending ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-accent-soft p-3 text-sm"
        >
          <span className="flex-1 font-bold">{t("inboxError")}</span>
          <button
            type="button"
            onClick={() => {
              setInboxFailed(false);
              reload();
            }}
            className="tap min-h-11 rounded-full bg-surface px-4 font-bold"
          >
            {tc("retry")}
          </button>
        </div>
      ) : (
        <h3 id="requests" className="mt-4 mb-2 scroll-mt-4 font-bold">
          {t("inbox", { n: pending ? pending.length : "…" })}
        </h3>
      )}
      {pending && pending.length === 0 && (
        <div className="flex items-center gap-3">
          <SpotArt kind="mailbox" className="h-16 w-24 shrink-0" />
          <p className="text-sm text-muted">{t("inboxEmpty")}</p>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {(pending ?? []).map((r) => {
          const why = blocked(r);
          return (
            <li key={r.id} className="rounded-xl bg-surface-2 p-3">
              <p className="font-bold">
                {r.name} · {dayLabel.format(new Date(`${r.day}T00:00:00Z`))}{" "}
                {time.format(new Date(r.start_at))}–{time.format(new Date(r.end_at))}
              </p>
              {r.note && <p className="text-sm whitespace-pre-line text-muted">{r.note}</p>}
              {why && (
                <p className="text-sm font-bold text-accent">{t(why === "past" ? "past" : "noLongerFree")}</p>
              )}
              <div className="mt-2 flex gap-2">
                {/* Accept only once the plan is loaded, so a stale request can't re-flow the day (R2-2). */}
                {!why && days && (
                  <Button
                    disabled={busy}
                    aria-label={t("acceptName", { name: r.name })}
                    onClick={() => answer(r, true)}
                  >
                    {t("accept")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={t("declineName", { name: r.name })}
                  onClick={() => answer(r, false)}
                >
                  {t("decline")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {answered.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
          {answered.map((r) => (
            <li key={r.id}>
              {r.name} · {dayLabel.format(new Date(`${r.day}T00:00:00Z`))} {time.format(new Date(r.start_at))}{" "}
              · {t(`status.${r.status}`)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Clipboard write started inside the tap; a browser without the API rejects (shown as an error). */
function copyText(s: string): Promise<void> {
  return navigator.clipboard?.writeText
    ? navigator.clipboard.writeText(s)
    : Promise.reject(new Error("no clipboard"));
}
