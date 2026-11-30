"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { formatTime } from "@/lib/format";
import { useNow } from "@/lib/hooks/useNow";
import { useBlockClock } from "@/lib/today/blockClock";
import { leftParts, nowState } from "@/lib/today/nowBar";

/** Screens that show the bar: Today already shows its block; setup screens stay plain. */
const HIDDEN = ["/today", "/welcome"];

/**
 * The Now bar (Block Clock, Minnie OK 2026-11-30): on every other tab, a slim bar above the tabs
 * says what's on, the time left (live), and what's next; tap to open Today. Like a music app's
 * mini player. Nothing at night (Sleep) or when Today hasn't saved a day on this device.
 */
export function NowBar() {
  const t = useTranslations("nowBar");
  const names = useTranslations("blocks");
  const pathname = usePathname();
  const blocks = useBlockClock((s) => s.blocks);
  const tz = useBlockClock((s) => s.timezone) ?? "Asia/Bangkok";
  const now = useNow(1000);
  const hidden = HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const st = now && !hidden ? nowState(blocks, now) : null;

  // Room for the bar under the page, so the bottom of each screen stays reachable.
  const shown = st !== null;
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--now-bar", shown ? "64px" : "0px");
    return () => root.style.setProperty("--now-bar", "0px");
  }, [shown]);

  if (!st) return null;
  const block = names(`name.${st.key}`);
  const p = leftParts(st.leftMs);
  const left = p.clock ? t("leftClock", { clock: p.clock }) : t("leftHours", { h: p.h, m: p.m });
  const next = st.next
    ? t("next", { block: names(`name.${st.next.key}`), start: formatTime(st.next.start, tz) })
    : "";
  return (
    <Link
      href="/today"
      aria-label={
        next
          ? t("label", { block, end: formatTime(st.end, tz), left, next })
          : t("labelLast", { block, end: formatTime(st.end, tz), left })
      }
      className="tap fixed inset-x-2 bottom-[calc(80px+env(safe-area-inset-bottom))] z-30 flex min-h-14 flex-col justify-center gap-1 rounded-2xl bg-surface px-4 py-2 shadow-none ring-1 ring-line lg:static lg:mx-6 lg:mt-3"
    >
      <span className="flex items-baseline justify-between gap-3 text-sm" aria-hidden="true">
        <span className="min-w-0 truncate font-extrabold">
          {block} · {t("until", { end: formatTime(st.end, tz) })}
        </span>
        <span className="shrink-0 font-bold text-primary tabular-nums">{left}</span>
      </span>
      <span className="flex items-center gap-3 text-xs text-muted" aria-hidden="true">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
          <span
            className="block h-full rounded-full bg-primary"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, st.share)) * 100)}%` }}
          />
        </span>
        {next && <span className="shrink-0">{next}</span>}
      </span>
    </Link>
  );
}
