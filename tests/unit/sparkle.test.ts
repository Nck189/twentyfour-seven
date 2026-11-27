import { describe, expect, it } from "vitest";
import { SPARKLE } from "@/content/game";
import { sparkleChance, sparkleParts, type SparkleInput } from "@/lib/game/sparkle";

const none: SparkleInput = {
  first10Days: 0,
  weatherDays: 0,
  perfect: false,
  streak: 0,
  harvests: 0,
  dust: false,
  sincePity: 0,
};

describe("sparkle chance (Minnie OK 2026-11-27)", () => {
  it("starts at 2% and grows with real habits while the crop grew", () => {
    expect(sparkleChance(none)).toBe(0.02);
    expect(sparkleChance({ ...none, first10Days: 3 })).toBe(0.05);
    expect(sparkleChance({ ...none, first10Days: 3, weatherDays: 2, perfect: true, streak: 7 })).toBe(0.09);
  });
  it("Som's green thumb adds 0.5% every 25 harvests, up to 3%; dust adds 2% once", () => {
    expect(sparkleChance({ ...none, harvests: 24 })).toBe(0.02);
    expect(sparkleChance({ ...none, harvests: 50 })).toBe(0.03);
    expect(sparkleChance({ ...none, harvests: 5000 })).toBe(0.05);
    expect(sparkleChance({ ...none, dust: true })).toBe(0.04);
  });
  it("caps at 15%, and the 40th harvest without one is sure", () => {
    expect(sparkleChance({ ...none, first10Days: 30, weatherDays: 30, perfect: true })).toBe(SPARKLE.cap);
    expect(sparkleChance({ ...none, sincePity: 38 })).toBe(0.02);
    expect(sparkleChance({ ...none, sincePity: 39 })).toBe(1);
  });
  it("the breakdown lists only what adds something (and the base)", () => {
    expect(sparkleParts({ ...none, first10Days: 2, streak: 3 }).map((p) => p.key)).toEqual([
      "base",
      "first10",
    ]);
  });
});

describe("sparkle crops at the market", () => {
  it("parse as the crop with sparkle on, and sell for 3× (season too)", async () => {
    const { parseItem, sellPrice } = await import("@/lib/game/market");
    expect(parseItem("sparkle:radish:gold:150")).toEqual({
      kind: "crop",
      cropId: "radish",
      quality: "gold",
      mult: 1.5,
      sparkle: true,
    });
    expect(sellPrice("sparkle:radish:gold:150", 1)).toBe(3 * sellPrice("crop:radish:gold:150", 1)!);
    expect(parseItem("sparkle:radish")).toBeNull();
    expect(parseItem("sparkle:nope:gold:100")).toBeNull();
  });
});
