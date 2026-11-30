/**
 * The Now bar (Block Clock, Minnie OK 2026-11-30): what's on, how long is left, what's next, from
 * the day Today saved on this device. Pure, so it's unit-tested.
 */
import type { BlockKey } from "@/content/blocks";
import { blockAt, type SavedBlock } from "./blockClock";

export type NowState = {
  key: BlockKey;
  end: Date;
  /** Milliseconds left in the block. */
  leftMs: number;
  /** How far through it (0..1). */
  share: number;
  next: { key: BlockKey; start: Date } | null;
};

/** Now's block (none during Sleep: the bar rests at night), with what comes after it. */
export function nowState(blocks: readonly SavedBlock[], now: Date): NowState | null {
  const cur = blockAt(blocks, now);
  if (!cur || cur.key === "sleep") return null;
  const total = cur.end.getTime() - cur.start.getTime();
  const after = blocks
    .map((b) => ({ key: b.key, start: new Date(b.start) }))
    .filter((b) => !Number.isNaN(b.start.getTime()) && b.start.getTime() >= cur.end.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  return {
    key: cur.key,
    end: cur.end,
    leftMs: cur.end.getTime() - now.getTime(),
    share: total > 0 ? (now.getTime() - cur.start.getTime()) / total : 0,
    next: after ?? null,
  };
}

/** "42:10" under an hour; hours and minutes above it (the caller words those). */
export function leftParts(ms: number): { h: number; m: number; clock: string | null } {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return { h, m, clock: h === 0 ? `${m}:${String(sec).padStart(2, "0")}` : null };
}
