"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { SparkleIcon } from "@/components/art/farm/SparkleArt";
import { SPARKLE } from "@/content/game";
import { sparkleChance, sparkleHint, sparkleParts, sparklePityLeft, type SparkleInput } from "@/lib/game";

const pct = (n: number) => Math.round(n * 1000) / 10;

/**
 * The plot's sparkle chance in one line (Minnie: explain it, but not long). A tap opens what it
 * is made of, one short line per part, and one hint for what would raise it. The server rolls
 * against the same number (harvest-parity test).
 */
export function SparkleLine({
  input,
  ready = false,
  untracked = false,
}: {
  input: SparkleInput;
  /** Ripe: it has stopped growing, so the hint is only what counts at harvest. */
  ready?: boolean;
  /** An untracked block's plot: no first 10 minutes to suggest. */
  untracked?: boolean;
}) {
  const t = useTranslations("farm.sparkle");
  const [open, setOpen] = useState(false);
  const id = useId();
  const chance = sparkleChance(input);
  const sure = chance >= 1;
  const parts = sparkleParts(input);
  const hint = sparkleHint(input, { ready, untracked });
  return (
    <div className="mt-3 rounded-xl bg-surface-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="tap flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm"
      >
        <SparkleIcon className="h-5 w-5 shrink-0" />
        <span className="flex-1 font-bold">{sure ? t("sure") : t("chance", { n: pct(chance) })}</span>
        <span className="text-xs font-bold text-primary">{open ? t("less") : t("why")}</span>
      </button>
      {open && (
        <div id={id} className="px-3 pb-3 text-sm">
          <p className="text-muted">{t("what")}</p>
          {!sure && (
            <ul className="mt-2 flex flex-col gap-0.5">
              {parts.map((p) => (
                <li key={p.key} className="flex justify-between gap-3">
                  <span>{t(`part.${p.key}`, { n: p.n ?? 0 })}</span>
                  <span className="font-bold tabular-nums">+{pct(p.add)}%</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">
            {t("rules", { cap: pct(SPARKLE.cap), left: sparklePityLeft(input.sincePity) })}
          </p>
          {hint && <p className="mt-1 text-xs font-bold text-primary">{t(hint)}</p>}
        </div>
      )}
    </div>
  );
}
