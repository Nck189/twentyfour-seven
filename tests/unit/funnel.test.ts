import { describe, expect, it } from "vitest";
import { MIN_N, MIN_PEOPLE, pilotFunnel, type FunnelInput } from "@/lib/stats/funnel";

const days = ["2026-11-20", "2026-11-21", "2026-11-22"];
const base = (over: Partial<FunnelInput> = {}): FunnelInput => ({
  days,
  active: new Set(),
  wakeInWindow: new Set(),
  nightTicket: new Set(),
  checkIns: new Set(),
  settings: new Map(),
  users: {},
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
        users: { plan_as_usual: new Set(["a", "b"]) },
        pulse: ["never", "bit", "never"],
      }),
    );
    // Two people: too few to show anything (G7 EF S2), whatever the days.
    expect(f).toMatchObject({ activeDays: 6, people: 2, enough: false, untrackedPeople: null });
    expect(f.wake).toEqual({ n: null, rate: null });
    expect(f.tools.plan_as_usual).toBeNull();
    expect(f.pulse).toEqual({ never: 2, bit: 1, often: 0, n: 3 });
    expect(MIN_N).toBe(5);
  });
  it("days outside the window don't count", () => {
    const f = pilotFunnel(base({ active: new Set(["a|2026-11-01"]) }));
    expect(f).toMatchObject({ activeDays: 0, people: 0, wake: { n: null, rate: null } });
  });
  it("G7 EF S2: fewer than MIN_PEOPLE people hides every share and count, however many days they logged", () => {
    const days14 = Array.from({ length: 14 }, (_, i) => `2026-11-${String(10 + i).padStart(2, "0")}`);
    const active = new Set(days14.map((d) => `solo|${d}`));
    const f = pilotFunnel(
      base({
        days: days14,
        active,
        wakeInWindow: active,
        checkIns: new Set(days14.map((d) => `solo|${d}|work`)),
        settings: new Map([
          ["solo", [{ key: "free", tracked_log: [{ from: "2026-11-01", tracked: false }] }]],
        ]),
        users: { plan_as_usual: new Set(["solo"]) },
      }),
    );
    expect(f.enough).toBe(false);
    expect(f.wake).toEqual({ n: null, rate: null }); // not even the day count (G7 EF re-review)
    expect(f.blocks.work.rate).toBeNull();
    expect(f.untrackedPeople).toBeNull();
    expect(f.tools.plan_as_usual).toBeNull();
    expect(MIN_PEOPLE).toBe(5);
  });
  it("a block's share needs MIN_PEOPLE people tracking it, not just enough days", () => {
    const people = ["a", "b", "c", "d", "e"];
    const active = new Set(people.flatMap((u) => days.map((d) => `${u}|${d}`)));
    // Only a and b track Focus.
    const off = [{ key: "focus" as const, tracked_log: [{ from: "2026-01-01", tracked: false }] }];
    const f = pilotFunnel(base({ active, settings: new Map(["c", "d", "e"].map((u) => [u, off])) }));
    expect(f.enough).toBe(true);
    expect(f.wake).toMatchObject({ n: 15, rate: 0 });
    expect(f.blocks.focus).toEqual({ n: null, rate: null }); // 2 people track it: nothing shown
    expect(f.blocks.work.rate).toBe(0);
    expect(f.untrackedPeople).toBe(3);
  });
});
