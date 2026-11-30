"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { CropArt } from "@/components/art/farm/CropArt";
import { QualityStar } from "@/components/art/farm/Fx";
import { Art } from "@/components/art/farm/parts";
import { SparkleOverlay } from "@/components/art/farm/SparkleArt";
import type { CropId } from "@/content/crops";
import type { Quality } from "@/content/game";
import { usePrefs } from "@/lib/store/prefs";

const DURATION_MS = 1600;
/** A sparkle stays a little longer: it is rare and its two lines are worth reading. */
const SPARKLE_MS = 2600;
const BITS = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * The harvest moment (SPEC §8.2 "harvest feel matters most"): the crop pops out of the soil
 * (squash → stretch → settle), juicy bits burst, "+1 Carrot". ≤ 1.6 s, tap to skip; skipped
 * entirely with reduced motion or the "skip animations" setting. A sparkle crop (Minnie OK
 * 2026-11-27) adds twinkles and says why it matters; with motion off it still shows, standing still,
 * so a rare harvest never passes unseen.
 */
export function HarvestPop({
  cropId,
  quality,
  value,
  sparkle = false,
  firstKindCoins,
  onDone,
}: {
  cropId: CropId;
  quality: Quality;
  /** What it sells for at the market (economy v2), when known. */
  value?: number;
  sparkle?: boolean;
  /** Coins for the first sparkle of this kind (the sparkle dex), when it was one. */
  firstKindCoins?: number;
  onDone: () => void;
}) {
  const reduce = useReducedMotion();
  const skip = usePrefs((s) => s.skipAnimations) || Boolean(reduce);
  const t = useTranslations("farm");
  const tc = useTranslations("common");
  const ts = useTranslations("farm.sparkle");
  const crop = useTranslations("crops")(cropId);
  const still = skip && sparkle;

  useEffect(() => {
    const id = setTimeout(onDone, sparkle ? SPARKLE_MS : skip ? 0 : DURATION_MS);
    return () => clearTimeout(id);
  }, [onDone, skip, sparkle]);

  if (skip && !sparkle) return null;
  // With motion off, everything starts where it ends (no pop, no burst).
  const from = <T,>(v: T): T | false => (still ? false : v);
  return (
    <AnimatePresence>
      {sparkle && (
        // Outside the "Close" button, whose label would hide it from screen readers (G7 SPK S4-9).
        <p key="sr" role="status" className="sr-only">
          {[
            ts("pop", { crop }),
            value !== undefined ? ts("popValue", { n: value }) : ts("popPrice"),
            firstKindCoins !== undefined ? ts("firstKind", { n: firstKindCoins }) : "",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      <motion.button
        key="pop"
        type="button"
        aria-label={tc("close")}
        onClick={onDone}
        className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-bg/70"
        initial={from({ opacity: 0 })}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
      >
        <div className="relative h-44 w-44">
          {!still &&
            BITS.map((deg, i) => (
              <motion.span
                key={deg}
                aria-hidden="true"
                className={`absolute top-1/2 left-1/2 h-3 w-3 rounded-full ${i % 2 ? "bg-warn-soft" : "bg-primary-soft"}`}
                initial={{ x: -6, y: -6, scale: 0 }}
                animate={{
                  x: Math.cos((deg * Math.PI) / 180) * 80 - 6,
                  y: Math.sin((deg * Math.PI) / 180) * 80 - 6,
                  scale: [0, 1.2, 0],
                }}
                transition={{ delay: 0.32, duration: 0.7, ease: "easeOut" }}
              />
            ))}
          <motion.div
            className="absolute inset-0"
            style={{ originY: 1 }}
            initial={from({ y: 40, scaleX: 1, scaleY: 1, opacity: 0 })}
            animate={
              still
                ? { y: 0, scaleX: 1, scaleY: 1, opacity: 1 }
                : {
                    y: [40, 40, -18, 0],
                    scaleX: [1, 1.25, 0.88, 1],
                    scaleY: [1, 0.75, 1.15, 1],
                    opacity: [0, 1, 1, 1],
                  }
            }
            transition={{ duration: 0.6, times: [0, 0.25, 0.65, 1], ease: "easeOut" }}
          >
            <CropArt cropId={cropId} stage={3} status="ready" className="h-44 w-44" />
          </motion.div>
          {sparkle && (
            <motion.div
              className="absolute inset-0"
              initial={from({ scale: 0.6, opacity: 0, rotate: -12 })}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              transition={{ delay: 0.55, type: "spring", stiffness: 260, damping: 12 }}
            >
              <SparkleOverlay className="h-44 w-44" />
            </motion.div>
          )}
          {quality !== "normal" && (
            <motion.div
              className="absolute -top-2 -right-2"
              initial={from({ scale: 0, rotate: -40 })}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ delay: 0.5, type: "spring", stiffness: 400, damping: 14 }}
            >
              <Art className="h-14 w-14">
                <QualityStar quality={quality} cx={24} cy={24} r={18} />
              </Art>
            </motion.div>
          )}
        </div>
        <motion.p
          className="text-2xl font-extrabold"
          initial={from({ y: 10, opacity: 0 })}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.45, duration: 0.25 }}
        >
          {sparkle ? ts("pop", { crop }) : t("harvested", { crop })}
        </motion.p>
        {sparkle && (value === undefined || firstKindCoins !== undefined) && (
          <motion.p
            aria-hidden="true"
            className="text-center text-sm font-bold text-primary"
            initial={from({ opacity: 0 })}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6, duration: 0.25 }}
          >
            {value === undefined && <span className="block">{ts("popPrice")}</span>}
            {firstKindCoins !== undefined && (
              <span className="block">{ts("firstKind", { n: firstKindCoins })}</span>
            )}
          </motion.p>
        )}
        {value !== undefined && (
          <motion.p
            className="text-sm font-bold text-muted"
            initial={from({ opacity: 0 })}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6, duration: 0.25 }}
          >
            {sparkle ? ts("popValue", { n: value }) : t("harvestValue", { n: value })}
          </motion.p>
        )}
      </motion.button>
    </AnimatePresence>
  );
}
