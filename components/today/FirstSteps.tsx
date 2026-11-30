"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { SomArt } from "@/components/art/Som";
import { FIRST_STEPS, FIRST_STEP_HREF } from "@/content/firstSteps";
import { logEvent } from "@/lib/db/events";
import { onWalletChange } from "@/lib/market/changes";
import { getSupabase } from "@/lib/supabase/client";
import { firstStepsView, type FirstStepsData } from "@/lib/tips/firstSteps";

const FOLD_KEY = "247-first-steps-folded";
/** The step's link with a fresh number, so a second tap lights the ring again. */
function withNonce(href: string): string {
  return `${href}&n=${Date.now()}`;
}
/**
 * Folded on this device, for this account (it stores the account's start time, so another account
 * on the same phone starts open). A convenience, so browser storage is fine; open when unknown.
 */
function readFolded(): string | null {
  try {
    return typeof window !== "undefined" ? localStorage.getItem(FOLD_KEY) : null;
  } catch {
    return null;
  }
}

/**
 * First steps with Som (Minnie 2026-11-30: the tutorial should teach by doing). On Today for a new
 * account: one step at a time, in Som's words, with why it matters and a "Show me" that opens the
 * exact spot and lights it up. Each step ticks itself from server facts once it's really done.
 * No skipping: it folds to one line instead, and leaves once every step is done.
 */
export function FirstSteps({ refresh = "" }: { refresh?: string }) {
  const t = useTranslations("firstSteps");
  const router = useRouter();
  const [data, setData] = useState<FirstStepsData | null>(null);
  const [foldedFor, setFoldedFor] = useState(readFolded);
  const [tick, setTick] = useState(0);

  // Harvests, capsules and check-ins elsewhere on the page change what's done.
  useEffect(() => onWalletChange(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && setTick((n) => n + 1);
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, []);
  // Something done on Today: ask now and once more a moment later, when its save has landed (the
  // first answer can come before an optimistic check-in reaches the server; G7 TUT R2 S4-5).
  useEffect(() => {
    if (!refresh) return;
    const later = setTimeout(() => setTick((n) => n + 1), 2000);
    return () => clearTimeout(later);
  }, [refresh]);
  useEffect(() => {
    let cancelled = false;
    void getSupabase()
      .rpc("first_steps")
      .then(({ data: d, error }) => {
        // Before the migration (or offline): no card rather than a broken one.
        if (!cancelled) setData(error ? null : (d as FirstStepsData));
      });
    return () => {
      cancelled = true;
    };
    // `refresh` changes when something is done on Today itself (I'm up, a block started, the Night
    // ritual): the card moves on at once (G7 TUT S2-1).
  }, [tick, refresh]);

  const view = firstStepsView(data, new Date());
  if (!view.show || !view.next) return null;
  const step = view.next;
  const me = data?.since ?? "";
  const folded = foldedFor === me;
  const fold = (v: boolean) => {
    const value = v ? me : "";
    setFoldedFor(value);
    try {
      localStorage.setItem(FOLD_KEY, value);
    } catch {
      // fine: it just opens again next time
    }
  };
  return (
    <section
      aria-labelledby="first-steps-title"
      className="mx-4 mb-3 flex flex-col gap-3 rounded-[var(--radius-lg)] bg-primary-soft p-4 lg:mx-6"
    >
      <div className="flex items-center gap-3">
        <SomArt pose="happy" className="h-10 w-10 shrink-0" />
        <h2 id="first-steps-title" className="min-w-0 flex-1 font-extrabold text-primary">
          {t("title")}{" "}
          <span className="text-sm font-bold text-muted">
            {t("progress", { done: view.done.length, total: view.total })}
          </span>
        </h2>
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls="first-steps-body"
          onClick={() => fold(!folded)}
          className="tap min-h-11 rounded-full px-3 text-sm font-bold text-primary"
        >
          {folded ? t("open") : t("fold")}
        </button>
      </div>
      {!folded && (
        <div id="first-steps-body" className="flex flex-col gap-3">
          <div className="rounded-xl bg-surface p-3">
            <p className="font-extrabold">{t(`step.${step}.title`)}</p>
            <p className="mt-1 text-sm">{t(`step.${step}.body`)}</p>
            <p className="mt-1 text-xs font-bold text-primary">{t(`step.${step}.gives`)}</p>
            <Link
              href={FIRST_STEP_HREF[step]}
              onClick={(e) => {
                void logEvent("first_steps_go", { step });
                // Open in a new tab (Cmd/Ctrl/Shift-click, middle click) stays a plain link.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                // A fresh number per tap, so the ring lights again on a second tap.
                e.preventDefault();
                router.push(withNonce(FIRST_STEP_HREF[step]));
              }}
              className="tap mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 font-bold text-on-primary"
            >
              {t("go")}
            </Link>
          </div>
          <ol className="flex flex-wrap gap-2" aria-label={t("listLabel")}>
            {FIRST_STEPS.map((s) => {
              const done = view.done.includes(s);
              return (
                <li
                  key={s}
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    done
                      ? "bg-primary text-on-primary"
                      : s === step
                        ? "bg-surface text-primary"
                        : "bg-surface/60 text-muted"
                  }`}
                >
                  {t(`step.${s}.short`)}
                  <span className="sr-only">{done ? t("doneSr") : ""}</span>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
