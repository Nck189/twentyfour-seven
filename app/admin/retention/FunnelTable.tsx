"use client";

import { useLocale, useTranslations } from "next-intl";
import { useBlockText } from "@/components/today/useBlockText";
import type { BlockKey } from "@/content/blocks";
import { MIN_PEOPLE, type Funnel, type Share } from "@/lib/stats/funnel";

const CHECK_IN_BLOCKS: BlockKey[] = ["focus", "work", "gradation", "free", "sleep"];

/**
 * F (Minnie OK 2026-11-27): pilot health. Shares of active person-days, how many people used the
 * flexible tools, and the weekly chore pulse. Counts only; nothing at all under MIN_PEOPLE people,
 * and "—" for a share under 5 person-days (G7 EF S2).
 */
export function FunnelTable({ f, days }: { f: Funnel; days: number }) {
  const t = useTranslations("admin.funnel");
  const text = useBlockText();
  const locale = useLocale();
  const pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const show = (s: Share) => (s.rate === null ? "—" : pct.format(s.rate));
  const row = (label: string, s: Share) => (
    <tr key={label} className="border-t border-surface-2">
      <th scope="row" className="p-2 text-left font-bold">
        {label}
      </th>
      <td className="p-2">{show(s)}</td>
      <td className="p-2 text-muted">{s.n ?? "—"}</td>
    </tr>
  );
  return (
    <section aria-labelledby="funnel-title" className="mx-auto max-w-3xl px-4 pb-6">
      <h2 id="funnel-title" className="mb-1 text-xl font-extrabold">
        {t("title")}
      </h2>
      <p className="mb-3 text-sm text-muted">{t("hint", { days })}</p>
      {!f.enough && (
        <p role="status" className="mb-3 rounded-xl bg-surface-2 p-3 text-sm font-bold">
          {t("tooFew", { min: MIN_PEOPLE })}
        </p>
      )}
      <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-surface p-3">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("title")}</caption>
          <thead>
            <tr className="text-left text-muted">
              <th scope="col" className="p-2">
                {t("what")}
              </th>
              <th scope="col" className="p-2">
                {t("share")}
              </th>
              <th scope="col" className="p-2">
                {t("days")}
              </th>
            </tr>
          </thead>
          <tbody>
            {row(t("wake"), f.wake)}
            {row(t("night"), f.night)}
            {row(t("either"), f.either)}
            {/* Wake and Down Time count through their anchors above, not check-ins (G7 EF S3). */}
            {CHECK_IN_BLOCKS.map((b) => row(t("block", { block: text.name(b) }), f.blocks[b]))}
          </tbody>
        </table>
      </div>
      <h3 className="mt-4 mb-1 font-bold">{t("tools")}</h3>
      <ul className="text-sm">
        <li>{t("untracked", { n: f.untrackedPeople ?? "—" })}</li>
        {(
          [
            "plan_as_usual",
            "appointment_added",
            "block_extended",
            "block_set_aside",
            "block_set_aside_undone",
            "block_tracked_set",
          ] as const
        ).map((k) => (
          <li key={k}>{t(`event.${k}`, { n: f.tools[k] ?? "—" })}</li>
        ))}
      </ul>
      <h3 className="mt-4 mb-1 font-bold">{t("pulse")}</h3>
      <p className="text-sm">
        {f.pulse.n < 5
          ? t("pulseFew", { n: f.pulse.n })
          : t("pulseCounts", { never: f.pulse.never, bit: f.pulse.bit, often: f.pulse.often })}
      </p>
    </section>
  );
}

export function FunnelError() {
  const t = useTranslations("admin.funnel");
  return (
    <p role="alert" className="mx-auto max-w-3xl px-4 pb-6 text-sm font-bold">
      {t("loadError")}
    </p>
  );
}
