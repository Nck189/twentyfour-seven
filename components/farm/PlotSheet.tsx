"use client";

import { Tip } from "@/components/tips/Tip";
import Link from "next/link";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { CropArt } from "@/components/art/farm/CropArt";
import { MutationIcon } from "@/components/art/farm/Fx";
import { PlotArt } from "@/components/art/farm/PlotArt";
import { Sheet } from "@/components/today/BlockSheet";
import { Button } from "@/components/ui/Button";
import type { BlockKey } from "@/content/blocks";
import { CROPS, STARTER_CROPS, type CropId } from "@/content/crops";
import { seasonMonthOf } from "@/content/seasonal";
import {
  oneMissFromDeath,
  oneMissFromWeeds,
  plotSparkleInput,
  type PlotView,
  type SparkleAccount,
} from "@/lib/game";
import { inSeasonOn, regrowsOn } from "@/lib/game/seasonal";
import { SparkleLine } from "./SparkleLine";

/** A month's full name in the app's language (1 = January). */
function useMonthName() {
  const locale = useLocale();
  return (m: number) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(2026, m - 1, 1)),
    );
}

/** Seed picker: seeds you own (from capsules) first, then the free starter seeds — as pictures. */
function SeedPicker({
  onPick,
  busy,
  seeds = {},
  today,
}: {
  onPick: (crop: CropId) => void;
  busy: boolean;
  seeds?: Partial<Record<CropId, number>>;
  /** The wake-day: a seasonal seed plants only in its month (STORY-R7). */
  today?: string;
}) {
  const t = useTranslations("farm");
  const crops = useTranslations("crops");
  const monthName = useMonthName();
  const owned = (Object.entries(seeds) as [CropId, number][]).filter(
    ([id, n]) => n > 0 && !STARTER_CROPS.includes(id),
  );
  const tile = (id: CropId, qty?: number) => {
    const month = seasonMonthOf(id);
    const waits = today !== undefined && month !== null && !inSeasonOn(id, today);
    const label = qty ? t("seedOwned", { crop: crops(id), n: qty }) : crops(id);
    return (
      <li key={id}>
        <button
          type="button"
          disabled={busy}
          aria-disabled={waits || undefined}
          onClick={() => {
            if (!waits) onPick(id);
          }}
          aria-label={waits ? t("seedWaits", { seed: label, month: monthName(month) }) : label}
          className="tap relative flex min-h-11 w-full flex-col items-center rounded-xl bg-surface-2 p-1 disabled:opacity-50"
        >
          {/* Out of its month: the art and name dim; the reason stays easy to read (G7 SEAS-3). */}
          <CropArt
            cropId={id}
            stage={3}
            status="ready"
            className={`h-14 w-14 ${waits ? "opacity-40" : ""}`}
          />
          <span
            className={`w-full truncate text-center text-xs font-bold ${waits ? "text-muted" : ""}`}
            aria-hidden="true"
          >
            {crops(id)}
          </span>
          {waits && (
            <span
              className="w-full text-center text-xs leading-snug font-bold text-primary"
              aria-hidden="true"
            >
              {t("seasonPlantIn", { month: monthName(month) })}
            </span>
          )}
          {qty !== undefined && (
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 rounded-full bg-primary px-1.5 text-[11px] font-bold text-on-primary"
            >
              {qty}
            </span>
          )}
        </button>
      </li>
    );
  };
  return (
    <div>
      {owned.length > 0 && (
        <>
          <p className="mb-2 text-sm font-bold text-muted">{t("yourSeeds")}</p>
          <ul className="mb-3 grid grid-cols-4 gap-2">{owned.map(([id, n]) => tile(id, n))}</ul>
        </>
      )}
      <p className="mb-2 text-sm font-bold text-muted">{t("starterSeeds")}</p>
      <ul className="grid grid-cols-4 gap-2">{STARTER_CROPS.map((id) => tile(id))}</ul>
      {owned.length === 0 && <p className="mt-2 text-sm text-muted">{t("moreSeeds")}</p>}
    </div>
  );
}

/** One plot up close: what's growing, how it's doing, and the one action that fits. */
export function PlotSheet({
  slot,
  plot,
  onPlant,
  seeds,
  onHarvest,
  onClose,
  untracked = false,
  sparkle = null,
  today,
}: {
  slot: BlockKey;
  /** The wake-day (seasonal seeds and seasonal regrowth, STORY-R7). */
  today?: string;
  /** The account's side of the sparkle chance (null before the sparkle migration: no line). */
  sparkle?: SparkleAccount | null;
  /** This block isn't tracked (rule B): the plot grows on every kept day. */
  untracked?: boolean;
  plot: PlotView | undefined;
  /** false: failed; "season": the server says it's out of its month. */
  onPlant: (crop: CropId, replace: boolean) => Promise<boolean | "season">;
  /** Seeds you own (capsules), shown first in the picker. */
  seeds?: Partial<Record<CropId, number>>;
  onHarvest: () => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useTranslations("farm");
  const crops = useTranslations("crops");
  const block = useTranslations("blocks")(`name.${slot}`);
  const monthName = useMonthName();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<false | "action" | "season">(false);
  const [replacing, setReplacing] = useState(false);

  const act = async (fn: () => Promise<boolean | "season">) => {
    setBusy(true);
    setError(false);
    const ok = await fn();
    setBusy(false);
    if (ok !== true) setError(ok === "season" ? "season" : "action");
  };

  const errorLine = error && (
    <p role="alert" className="mt-3 rounded-xl bg-accent-soft p-3 text-sm font-bold">
      {error === "season" ? t("seasonRefused") : t("actionError")}
    </p>
  );

  if (!plot) {
    return (
      <Sheet title={t("plantTitle", { block })} onClose={onClose}>
        <p className="mb-3 text-muted">{t("plantHint", { block })}</p>
        <SeedPicker
          seeds={seeds}
          today={today}
          busy={busy}
          onPick={(c) => void act(() => onPlant(c, false))}
        />
        {errorLine}
      </Sheet>
    );
  }

  const name = crops(plot.cropId);
  const stage = plot.status === "dead" ? "dead" : plot.status === "ready" ? "ready" : "growing";
  return (
    <Sheet title={block} onClose={onClose}>
      <div className="flex items-center gap-4">
        <PlotArt
          cropId={plot.cropId}
          stage={plot.stage}
          status={plot.status}
          weeds={plot.weeds}
          wiltLevel={plot.wiltLevel}
          quality={plot.quality}
          mutations={plot.mutations}
          className="h-32 w-32 shrink-0"
        />
        <div className="min-w-0">
          <p className="text-xl font-extrabold">{name}</p>
          {stage === "growing" && (
            <>
              <p className="text-muted">{t("progress", { done: plot.growthDays, total: plot.growDays })}</p>
              <div className="mt-1 flex gap-1" aria-hidden="true">
                {Array.from({ length: plot.growDays }, (_, i) => (
                  <span
                    key={i}
                    className={`h-2.5 w-5 rounded-full ${i < plot.growthDays ? "bg-primary" : "bg-surface-2"}`}
                  />
                ))}
              </div>
            </>
          )}
          {stage === "ready" && <p className="font-bold text-primary">{t("ready")}</p>}
          {stage !== "dead" && plot.record.days > 0 && (
            <p className="text-sm text-muted">
              {t("quality")}: {t(`qualityName.${plot.quality}`)}
            </p>
          )}
        </div>
      </div>
      <Tip id="quality" when={stage !== "dead" && plot.record.days > 0} className="mx-0 mt-3" />

      {stage === "dead" && <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">{t("dead")}</p>}
      {untracked && stage !== "dead" && (
        <div className="mt-3 flex flex-col items-start gap-2 rounded-xl bg-surface-2 p-3 text-sm">
          <p>{t("untrackedPlot", { block })}</p>
          <Link
            href="/more/setup#tracked"
            className="tap inline-flex min-h-11 items-center rounded-full bg-surface px-4 font-bold text-primary"
          >
            {t("untrackedLink")}
          </Link>
        </div>
      )}
      {stage === "growing" && oneMissFromDeath(plot) && (
        <p role="alert" className="mt-3 rounded-xl bg-warn-soft p-3 text-sm font-bold">
          {t("lastChance")}
        </p>
      )}
      {stage === "growing" && oneMissFromWeeds(plot) && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm">{t("weedsTomorrow")}</p>
      )}
      {stage === "growing" && plot.weeds && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm">{t("weeds")}</p>
      )}
      {stage !== "dead" && plot.wiltLevel > 0 && (
        <p className="mt-3 rounded-xl bg-warn-soft p-3 text-sm">{t("wilt")}</p>
      )}
      {(() => {
        const month = seasonMonthOf(plot.cropId);
        if (stage === "dead" || month === null || !CROPS[plot.cropId].regrow || today === undefined)
          return null;
        return (
          <p className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
            {regrowsOn(plot.cropId, today, plot.since)
              ? t("seasonRegrowsUntil", { month: monthName(month) })
              : t("seasonLastHarvest", { month: monthName(month) })}
          </p>
        );
      })()}

      {plot.mutations.length > 0 && stage !== "dead" && (
        <div className="mt-3">
          <p className="mb-1 text-sm font-bold text-muted">
            {t("weatherOnCrop")} · {t("multiplier", { n: plot.multiplier })}
          </p>
          <ul className="flex flex-wrap gap-2">
            {plot.mutations.map((m) => (
              <li
                key={m}
                className="flex items-center gap-1 rounded-full bg-surface-2 py-1 pr-3 pl-1 text-sm"
              >
                <MutationIcon id={m} className="h-6 w-6" />
                <span className="font-bold">{t(`mutation.${m}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sparkle && stage !== "dead" && (
        <SparkleLine
          input={plotSparkleInput(plot, sparkle)}
          ready={stage === "ready"}
          untracked={untracked}
        />
      )}

      <div className="mt-4">
        {stage === "ready" && (
          <Button className="w-full" disabled={busy} onClick={() => void act(onHarvest)}>
            {t("harvest")}
          </Button>
        )}
        {stage === "dead" && (
          <>
            <p className="mb-2 font-bold">{t("clear")}</p>
            <SeedPicker
              seeds={seeds}
              today={today}
              busy={busy}
              onPick={(c) => void act(() => onPlant(c, true))}
            />
          </>
        )}
        {stage === "growing" &&
          (replacing ? (
            <div className="rounded-xl bg-surface-2 p-3">
              <p className="font-bold">{t("replaceTitle", { crop: name })}</p>
              <p className="mb-3 text-sm text-muted">{t("replaceBody")}</p>
              <SeedPicker
                seeds={seeds}
                today={today}
                busy={busy}
                onPick={(c) => void act(() => onPlant(c, true))}
              />
            </div>
          ) : (
            <Button variant="secondary" className="w-full" onClick={() => setReplacing(true)}>
              {t("replace")}
            </Button>
          ))}
      </div>
      {errorLine}
    </Sheet>
  );
}
