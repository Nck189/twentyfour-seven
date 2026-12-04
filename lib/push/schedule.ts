/**
 * Push notifications (SPEC §9, M11): which reminders a day has, as pure data. Today plans them
 * from the day's blocks and uploads them (`set_push_schedule`); the server sends the due ones and
 * skips any that no longer apply (`push_due`: block already started, "I'm up" already pressed,
 * Night ritual already done). Every push shows a notification (iOS: no silent push).
 */
import type { BlockKey } from "@/content/blocks";
import { localParts } from "@/lib/time";

/** The switchable kinds (More → Notifications). "halfway" follows the "ending" switch. */
export const PUSH_KINDS = ["block_start", "first10", "ending", "wake", "night"] as const;
export type PushKind = (typeof PUSH_KINDS)[number] | "halfway";

/**
 * How often (Block Clock, Minnie OK 2026-11-30): calm = the anchors and Focus starting;
 * balanced (default) = every tracked block's start but Free, the first-10 nudge, and "10 min
 * left · next …" for blocks of an hour or more; full = also Free, and halfway on long blocks.
 */
export const PUSH_MODES = ["calm", "balanced", "full"] as const;
export type PushMode = (typeof PUSH_MODES)[number];

export type PushPrefs = Record<(typeof PUSH_KINDS)[number], boolean> & {
  mode: PushMode;
  /** Someone asked for a time on the share link (sent by the server, not planned). */
  booking: boolean;
  /** Local "HH:MM"; both set = no pushes from start until end (may wrap midnight). */
  quietStart: string | null;
  quietEnd: string | null;
};
export const DEFAULT_PUSH_PREFS: PushPrefs = {
  block_start: true,
  first10: true,
  ending: true,
  wake: true,
  night: true,
  mode: "balanced",
  booking: true,
  quietStart: null,
  quietEnd: null,
};

export type PushBlock = { key: BlockKey; start: Date; end: Date; first10: string | null };
export type PlannedPush = {
  kind: PushKind;
  /** Unique per user: `<kind>:<wake-day>[:<block>]`. */
  ref: string;
  fireAt: Date;
  block: BlockKey | null;
  /** The wake-day the push is about (the server checks it before sending). */
  day: string;
  /** The block that ends as this one starts (one notification for both, Block Clock). */
  prev?: BlockKey | null;
  /** The block after this one (for "10 min left · next …"). */
  next?: { key: BlockKey; start: Date; end: Date } | null;
  /** How far through its block (0..1) at the time it fires, for the progress bar. */
  progress?: number;
  /** When its block ends. */
  end?: Date;
};

/** The first-10 nudge comes this long after a block's start, only if it hasn't started. */
export const FIRST10_NUDGE_MIN = 10;
/** The "I'm up" reminder comes this long after the wake target, only if not pressed yet. */
export const WAKE_REMIND_MIN = 10;
/** Plans further ahead than this are dropped (re-planned when Today opens again). */
export const PLAN_AHEAD_MS = 36 * 60 * 60_000;
/** "N min left · next …" comes this long before a block ends... */
export const ENDING_SOON_MIN = 10;
/** ...for blocks at least this long (Minnie OK 2026-11-30: every block of an hour or more). */
export const ENDING_MIN_BLOCK_MIN = 60;
/** "Halfway" (full mode only) for blocks at least this long. */
export const HALFWAY_MIN_BLOCK_MIN = 120;
/** A nudge or a halfway closer than this to another notification is left out (one at a time). */
export const NEAR_MIN = 10;

/** The blocks with a session to keep track of (Wake, Down Time and Sleep have their anchors). */
const SESSION: readonly BlockKey[] = ["focus", "work", "gradation", "free"];

/** A 10-step bar for a share 0..1, e.g. ▰▰▰▰▰▰▰▰▰▱ (text, so it shows on every phone). */
export function progressBar(share: number): string {
  const n = Math.max(0, Math.min(10, Math.round(share * 10)));
  return "▰".repeat(n) + "▱".repeat(10 - n);
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function inQuietHours(
  at: Date,
  prefs: Pick<PushPrefs, "quietStart" | "quietEnd">,
  tz: string,
): boolean {
  if (!prefs.quietStart || !prefs.quietEnd) return false;
  const p = localParts(at, tz);
  const t = p.hour * 60 + p.minute;
  const a = toMin(prefs.quietStart);
  const b = toMin(prefs.quietEnd);
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

/**
 * The day's reminders (Block Clock, Minnie OK 2026-11-30): each session block's start (merged with
 * the end of the block before it: one notification per change), a first-10 nudge, "N min left ·
 * next …" before long blocks end, and halfway in full mode; the Night ritual at Down Time; this
 * day's and tomorrow's "I'm up". Which ones depends on the mode. Only future ones within
 * PLAN_AHEAD_MS, minus quiet hours and turned-off kinds; a nudge or halfway next to another
 * notification is left out. The caller leaves out blocks this person doesn't track (rule B).
 */
export function planPushes(input: {
  /** The wake-day these blocks belong to. */
  day: string;
  /** The next wake-day (for tomorrow's "I'm up" reminder). */
  nextDay: string;
  blocks: readonly PushBlock[];
  prefs: PushPrefs;
  tz: string;
  now: Date;
  /** Vacation/Sick: no block nudges (G7 R-M11-8). */
  mode?: "normal" | "vacation" | "sick";
}): PlannedPush[] {
  const { day, nextDay, blocks, prefs, tz, now } = input;
  const nudges = (input.mode ?? "normal") === "normal";
  const mode = prefs.mode ?? "balanced";
  const out: PlannedPush[] = [];
  const ordered = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime());
  ordered.forEach((b, i) => {
    if (b.key === "down") {
      if (prefs.night) out.push({ kind: "night", ref: `night:${day}`, fireAt: b.start, block: "down", day });
      return;
    }
    if (b.key === "sleep") {
      if (prefs.wake)
        out.push({
          kind: "wake",
          ref: `wake:${nextDay}`,
          fireAt: new Date(b.end.getTime() + WAKE_REMIND_MIN * 60_000),
          block: null,
          day: nextDay,
        });
      return;
    }
    if (b.key === "wake") {
      // Today flips to the new day at the wake target, so this day's own "I'm up" reminder must be
      // planned from its Wake block too, or a re-plan in the first minutes deletes it (G7 R-M11-2).
      if (prefs.wake)
        out.push({
          kind: "wake",
          ref: `wake:${day}`,
          fireAt: new Date(b.start.getTime() + WAKE_REMIND_MIN * 60_000),
          block: null,
          day,
        });
      return;
    }
    if (!nudges || !SESSION.includes(b.key)) return;
    const before = ordered[i - 1];
    const after = ordered[i + 1];
    const next = after ? { key: after.key, start: after.start, end: after.end } : null;
    const lenMin = (b.end.getTime() - b.start.getTime()) / 60_000;
    const free = b.key === "free";
    const startOn =
      mode === "full" || (mode === "balanced" && !free) || (mode === "calm" && b.key === "focus");
    if (prefs.block_start && startOn)
      out.push({
        kind: "block_start",
        ref: `block_start:${day}:${b.key}`,
        fireAt: b.start,
        block: b.key,
        day,
        prev:
          before && SESSION.includes(before.key) && before.end.getTime() === b.start.getTime()
            ? before.key
            : null,
        end: b.end,
      });
    const nudge = new Date(b.start.getTime() + FIRST10_NUDGE_MIN * 60_000);
    if (prefs.first10 && mode !== "calm" && b.first10 && nudge < b.end)
      out.push({
        kind: "first10",
        ref: `first10:${day}:${b.key}`,
        fireAt: nudge,
        block: b.key,
        day,
        end: b.end,
      });
    const longEnough = mode === "full" || !free;
    if (prefs.ending && mode !== "calm" && longEnough && lenMin >= ENDING_MIN_BLOCK_MIN)
      out.push({
        kind: "ending",
        ref: `ending:${day}:${b.key}`,
        fireAt: new Date(b.end.getTime() - ENDING_SOON_MIN * 60_000),
        block: b.key,
        day,
        next,
        progress: (lenMin - ENDING_SOON_MIN) / lenMin,
        end: b.end,
      });
    if (prefs.ending && mode === "full" && lenMin >= HALFWAY_MIN_BLOCK_MIN)
      out.push({
        kind: "halfway",
        ref: `halfway:${day}:${b.key}`,
        fireAt: new Date(b.start.getTime() + (lenMin / 2) * 60_000),
        block: b.key,
        day,
        next,
        progress: 0.5,
        end: b.end,
      });
  });
  const kept = out
    .filter((p) => p.fireAt > now && p.fireAt.getTime() - now.getTime() <= PLAN_AHEAD_MS)
    .filter((p) => !inQuietHours(p.fireAt, prefs, tz))
    .sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
  // One at a time: a nudge or a halfway right next to another notification is left out.
  return kept.filter(
    (p) =>
      (p.kind !== "first10" && p.kind !== "halfway") ||
      !kept.some((q) => q !== p && Math.abs(q.fireAt.getTime() - p.fireAt.getTime()) < NEAR_MIN * 60_000),
  );
}
