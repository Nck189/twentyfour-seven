"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { logEvent } from "@/lib/db/events";
import { PULSE, type Pulse } from "@/lib/stats/funnel";

const KEY = "247-pulse-week";
function readWeek(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/**
 * F (Minnie OK 2026-11-27): one optional tap in the weekly review, "Did 24/7 feel like a chore this
 * week?", so the pilot can see whether people feel forced. Counted on /admin/retention (never by
 * name). Asked once a week per device.
 */
export function ForcedPulse({ week }: { week: string }) {
  const t = useTranslations("stats.pulse");
  const [answered, setAnswered] = useState<string | null>(() => readWeek());
  if (answered === week) return <p className="mt-3 text-sm text-muted">{t("thanks")}</p>;
  const answer = (a: Pulse) => {
    void logEvent("pulse_forced", { answer: a, week });
    setAnswered(week);
    try {
      localStorage.setItem(KEY, week);
    } catch {
      // Private mode: it may ask again next time; harmless.
    }
  };
  return (
    <section aria-labelledby="pulse-title" className="mt-4 flex flex-col gap-2">
      <h3 id="pulse-title" className="text-sm font-bold">
        {t("title")}
      </h3>
      <div className="flex flex-wrap gap-2">
        {PULSE.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => answer(a)}
            className="tap min-h-11 rounded-full bg-surface-2 px-4 text-sm font-bold"
          >
            {t(a)}
          </button>
        ))}
      </div>
    </section>
  );
}
