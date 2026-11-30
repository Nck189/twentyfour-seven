import { describe, expect, it } from "vitest";
import { leftParts, nowState } from "@/lib/today/nowBar";
import type { SavedBlock } from "@/lib/today/blockClock";

/** Bangkok wall time on 1 Dec 2026 (UTC+7). */
const bkk = (h: number, m = 0, d = 1) => new Date(Date.UTC(2026, 11, d, h - 7, m));
const day: SavedBlock[] = [
  { key: "wake", start: bkk(7).toISOString(), end: bkk(8).toISOString() },
  { key: "focus", start: bkk(8).toISOString(), end: bkk(11, 30).toISOString() },
  { key: "work", start: bkk(11, 30).toISOString(), end: bkk(17).toISOString() },
  { key: "down", start: bkk(22).toISOString(), end: bkk(23, 30).toISOString() },
  { key: "sleep", start: bkk(23, 30).toISOString(), end: bkk(7, 0, 2).toISOString() },
];

describe("Now bar (Block Clock)", () => {
  it("what's on, how far, what's next", () => {
    const s = nowState(day, bkk(10, 50))!;
    expect(s.key).toBe("focus");
    expect(s.leftMs).toBe(40 * 60_000);
    expect(s.share).toBeCloseTo(170 / 210, 6);
    expect(s.next).toEqual({ key: "work", start: bkk(11, 30) });
  });
  it("the next block can come after a gap (Work → Down Time)", () => {
    expect(nowState(day, bkk(16))!.next?.key).toBe("down");
  });
  it("rests at night and between saved blocks", () => {
    expect(nowState(day, bkk(1, 0, 2))).toBeNull(); // Sleep
    expect(nowState(day, bkk(19))).toBeNull(); // nothing saved for that hour
    expect(nowState([], bkk(10))).toBeNull();
  });
  it("time left: a clock under an hour, hours and minutes above", () => {
    expect(leftParts(42 * 60_000 + 10_000)).toEqual({ h: 0, m: 42, clock: "42:10" });
    expect(leftParts(72 * 60_000)).toEqual({ h: 1, m: 12, clock: null });
    expect(leftParts(-5000).clock).toBe("0:00");
  });
});
