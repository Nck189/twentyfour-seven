import { describe, expect, it } from "vitest";
import { MIN_N, pilotFunnel, type FunnelInput } from "@/lib/stats/funnel";

const days = ["2026-11-20", "2026-11-21", "2026-11-22"];
const base = (over: Partial<FunnelInput> = {}): FunnelInput => ({
  days,
  active: new Set(),
  wakeInWindow: new Set(),
  nightTicket: new Set(),
  checkIns: new Set(),
  settings: new Map(),
  events: {},
  pulse: [],
  ...over,
});

describe("pilot funnel (F)", () => {
  it("anchors and blocks as shares of active person-days; fewer than MIN_N days shows no share", () => {
    const users = ["a", "b"];
    const active = new Set(users.flatMap((u) => days.map((d) => `${u}|${d}`)));
    const f = pilotFunnel(
      base({
        active,
        wakeInWindow: new Set(["a|2026-11-20", "a|2026-11-21", "b|2026-11-20"]),
        nightTicket: new Set(["a|2026-11-20", "b|2026-11-22"]),
        checkIns: new Set(["a|2026-11-20|work", "b|2026-11-21|work"]),
        // b doesn't track Work from the 21st: those days leave Work's count.
        settings: new Map([["b", [{ key: "work", tracked_log: [{ from: "2026-11-21", tracked: false }] }]]]),
        events: { plan_as_usual: 3 },
        pulse: ["never", "bit", "never"],
      }),
    );
    expect(f).toMatchObject({ activeDays: 6, people: 2, untrackedPeople: 1, events: { plan_as_usual: 3 } });
    expect(f.wake).toEqual({ n: 6, rate: 3 / 6 });
    expect(f.night).toEqual({ n: 6, rate: 2 / 6 });
    expect(f.either).toEqual({ n: 6, rate: 4 / 6 });
    expect(f.blocks.work).toEqual({ n: 4, rate: null }); // 4 tracked days < MIN_N
    expect(f.blocks.focus).toEqual({ n: 6, rate: 0 });
    expect(f.pulse).toEqual({ never: 2, bit: 1, often: 0, n: 3 });
    expect(MIN_N).toBe(5);
  });
  it("days outside the window don't count", () => {
    const f = pilotFunnel(base({ active: new Set(["a|2026-11-01"]) }));
    expect(f).toMatchObject({ activeDays: 0, people: 0, wake: { n: 0, rate: null } });
  });
});
