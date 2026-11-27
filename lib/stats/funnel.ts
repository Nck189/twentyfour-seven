/**
 * F (Minnie OK 2026-11-27): pilot health for /admin/retention. Over the last N finished days,
 * across every person: how often the two anchors happen, which blocks get checked in (each out of
 * the days it was tracked), how the new flexible tools are used, and the weekly "felt forced?"
 * pulse. Counts only, never names; a share over fewer than MIN_N person-days shows as null ("—").
 * Pure; the admin page feeds it server-side rows.
 */
import { BLOCK_KEYS, trackedOn, type BlockKey, type BlockSetting } from "@/content/blocks";

export const MIN_N = 5;
export const PULSE = ["never", "bit", "often"] as const;
export type Pulse = (typeof PULSE)[number];

export type FunnelInput = {
  /** Days counted, oldest first (finished days only). */
  days: readonly string[];
  /** Person-days with anything logged (the "active" set), as `${user}|${date}`. */
  active: ReadonlySet<string>;
  wakeInWindow: ReadonlySet<string>;
  nightTicket: ReadonlySet<string>;
  /** Live block check-ins, as `${user}|${date}|${block}`. */
  checkIns: ReadonlySet<string>;
  settings: ReadonlyMap<string, readonly Pick<BlockSetting, "key" | "tracked_log">[]>;
  /** Event counts by type over the period (plan_as_usual, appointment_added, …). */
  events: Readonly<Record<string, number>>;
  /** The latest pulse answer per person. */
  pulse: readonly Pulse[];
};

export type Share = { n: number; rate: number | null };
export type Funnel = {
  activeDays: number;
  people: number;
  wake: Share;
  night: Share;
  either: Share;
  blocks: Record<BlockKey, Share>;
  untrackedPeople: number;
  events: Readonly<Record<string, number>>;
  pulse: Record<Pulse, number> & { n: number };
};

const share = (hits: number, n: number): Share => ({ n, rate: n >= MIN_N ? hits / n : null });

export function pilotFunnel(i: FunnelInput): Funnel {
  const days = new Set(i.days);
  const activeDays = [...i.active].filter((k) => days.has(k.split("|")[1]!));
  const people = new Set(activeDays.map((k) => k.split("|")[0]!));
  let wake = 0;
  let night = 0;
  let either = 0;
  for (const k of activeDays) {
    const w = i.wakeInWindow.has(k);
    const n = i.nightTicket.has(k);
    if (w) wake++;
    if (n) night++;
    if (w || n) either++;
  }
  const blocks = {} as Record<BlockKey, Share>;
  for (const b of BLOCK_KEYS) {
    let n = 0;
    let hits = 0;
    for (const k of activeDays) {
      const [user, date] = k.split("|") as [string, string];
      if (!trackedOn(i.settings.get(user) ?? [], b, date)) continue;
      n++;
      if (i.checkIns.has(`${k}|${b}`)) hits++;
    }
    blocks[b] = share(hits, n);
  }
  const untrackedPeople = [...people].filter((u) =>
    (i.settings.get(u) ?? []).some((s) => s.tracked_log?.at(-1)?.tracked === false),
  ).length;
  const pulse = { never: 0, bit: 0, often: 0, n: i.pulse.length };
  for (const p of i.pulse) pulse[p]++;
  return {
    activeDays: activeDays.length,
    people: people.size,
    wake: share(wake, activeDays.length),
    night: share(night, activeDays.length),
    either: share(either, activeDays.length),
    blocks,
    untrackedPeople,
    events: i.events,
    pulse,
  };
}
