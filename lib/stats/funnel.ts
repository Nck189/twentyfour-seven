/**
 * F (Minnie OK 2026-11-27): pilot health for /admin/retention. Over the last N finished days,
 * across every person: how often the two anchors happen, which blocks get checked in (each out of
 * the days it was tracked), how many people used the new flexible tools, and the weekly "felt
 * forced?" pulse. Counts only, never names. Nothing is shown about fewer than MIN_PEOPLE people
 * (the admin could subtract their own data otherwise, G7 EF S2), and a share also needs MIN_N
 * person-days. Pure; the admin page feeds it server-side rows.
 */
import { BLOCK_KEYS, trackedOn, untrackedBlocks, type BlockKey, type BlockSetting } from "@/content/blocks";

export const MIN_N = 5;
export const MIN_PEOPLE = 5;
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
  /** Who used each tool over the period (plan_as_usual, appointment_added, …): user ids by type. */
  users: Readonly<Record<string, ReadonlySet<string>>>;
  /** The latest pulse answer per person. */
  pulse: readonly Pulse[];
};

/** `n`: person-days counted; both null when too few people are behind it. */
export type Share = { n: number | null; rate: number | null };
export type Funnel = {
  activeDays: number;
  people: number;
  /** At least MIN_PEOPLE people: otherwise every share and count below is hidden. */
  enough: boolean;
  wake: Share;
  night: Share;
  either: Share;
  blocks: Record<BlockKey, Share>;
  untrackedPeople: number | null;
  /** People who used each tool (null when too few people overall). */
  tools: Readonly<Record<string, number | null>>;
  pulse: Record<Pulse, number> & { n: number };
};

const share = (hits: number, n: number, people: number): Share =>
  people < MIN_PEOPLE ? { n: null, rate: null } : { n, rate: n >= MIN_N ? hits / n : null };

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
  const enough = people.size >= MIN_PEOPLE;
  const blocks = {} as Record<BlockKey, Share>;
  for (const b of BLOCK_KEYS) {
    let n = 0;
    let hits = 0;
    const who = new Set<string>();
    for (const k of activeDays) {
      const [user, date] = k.split("|") as [string, string];
      if (!trackedOn(i.settings.get(user) ?? [], b, date)) continue;
      n++;
      who.add(user);
      if (i.checkIns.has(`${k}|${b}`)) hits++;
    }
    blocks[b] = share(hits, n, who.size);
  }
  const untrackedPeople = [...people].filter(
    (u) => untrackedBlocks(i.settings.get(u) ?? []).length > 0,
  ).length;
  const tools = Object.fromEntries(
    Object.entries(i.users).map(([k, set]) => [
      k,
      enough ? [...set].filter((u) => people.has(u)).length : null,
    ]),
  );
  const pulse = { never: 0, bit: 0, often: 0, n: i.pulse.length };
  for (const p of i.pulse) pulse[p]++;
  return {
    activeDays: activeDays.length,
    people: people.size,
    enough,
    wake: share(wake, activeDays.length, people.size),
    night: share(night, activeDays.length, people.size),
    either: share(either, activeDays.length, people.size),
    blocks,
    untrackedPeople: enough ? untrackedPeople : null,
    tools,
    pulse,
  };
}
