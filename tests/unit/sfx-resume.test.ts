import { describe, expect, it } from "vitest";
import { playOn, GESTURE_WINDOW_MS, type AudioLike } from "@/lib/sound/resume";

/** A context the way iOS leaves it after the app was in the background: suspended until resumed. */
function fakeCtx(startState: "running" | "suspended" | "interrupted" = "suspended") {
  const played: number[] = [];
  const ac: AudioLike & { played: number[] } = {
    state: startState,
    resume() {
      this.state = "running";
      return Promise.resolve();
    },
    played,
  };
  return ac;
}

describe("sounds after coming back to the app (iPhone, Minnie 2026-11-30)", () => {
  it("a sound from a tap plays once the suspended context resumes", async () => {
    const ac = fakeCtx("suspended");
    await playOn(ac, () => ac.played.push(1), { now: 1000, lastGesture: 990 });
    expect(ac.played).toEqual([1]);
  });
  it("after a call (interrupted) too", async () => {
    const ac = fakeCtx("interrupted");
    await playOn(ac, () => ac.played.push(1), { now: 1000, lastGesture: 900 });
    expect(ac.played).toEqual([1]);
  });
  it("a running context plays at once", async () => {
    const ac = fakeCtx("running");
    await playOn(ac, () => ac.played.push(1), { now: 1000, lastGesture: 0 });
    expect(ac.played).toEqual([1]);
  });
  it("with no tap just before, nothing piles up to play later (G7 F-1)", async () => {
    const ac = fakeCtx("suspended");
    await playOn(ac, () => ac.played.push(1), { now: 10_000, lastGesture: 10_000 - GESTURE_WINDOW_MS - 1 });
    expect(ac.played).toEqual([]);
  });
});
