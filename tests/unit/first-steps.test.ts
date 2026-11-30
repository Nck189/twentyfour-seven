import { describe, expect, it } from "vitest";
import { FIRST_STEPS, FIRST_STEP_HREF } from "@/content/firstSteps";
import { firstStepsView } from "@/lib/tips/firstSteps";

const now = new Date("2026-12-05T10:00:00Z");
const since = "2026-12-01T03:00:00Z";
const none = Object.fromEntries(FIRST_STEPS.map((s) => [s, false]));

describe("First steps with Som", () => {
  it("one step at a time, in the order a first day goes", () => {
    expect(firstStepsView({ ...none, since }, now)).toMatchObject({ show: true, next: "plant", done: [] });
    const v = firstStepsView({ ...none, plant: true, first10: true, since }, now);
    expect(v.next).toBe("capsule");
    expect(v.done).toEqual(["plant", "first10"]);
    // Done out of order: the earliest undone one is next.
    expect(firstStepsView({ ...none, night: true, since }, now).next).toBe("plant");
  });
  it("gone once every step is done, or after the first two weeks", () => {
    const all = Object.fromEntries(FIRST_STEPS.map((s) => [s, true]));
    expect(firstStepsView({ ...all, since }, now).show).toBe(false);
    expect(firstStepsView({ ...none, since: "2026-11-01T00:00:00Z" }, now).show).toBe(false);
    expect(firstStepsView(null, now).show).toBe(false);
    expect(firstStepsView({ ...none, since: null }, now).show).toBe(false);
  });
  it("every step leads somewhere and lights the thing to tap", () => {
    for (const s of FIRST_STEPS) expect(FIRST_STEP_HREF[s]).toMatch(new RegExp(`\\?coach=${s}$`));
  });
});
