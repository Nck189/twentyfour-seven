import { describe, expect, it } from "vitest";
import { SPARKLE } from "@/content/game";
import {
  plotSparkleInput,
  sparkleChance,
  sparkleParts,
  sparkleHint,
  sparklePityLeft,
  type SparkleInput,
} from "@/lib/game/sparkle";
import { stockOf } from "@/lib/game/factory";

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

describe("sparkle chance for one plot", () => {
  const account = { streak: 9, harvests: 50, sincePity: 3, dust: false };
  it("reads first-10 days, weather days and a rainbow from what the plot grew through", () => {
    const i = plotSparkleInput(
      { record: { first10Days: 2, weatherDays: 3 }, mutations: ["dew", "rainbow"] },
      account,
    );
    expect(i).toEqual({ ...account, first10Days: 2, weatherDays: 3, perfect: true });
    // 2 + 2 + 1.5 + 2 + 1 (streak 9) + 1 (50 harvests) = 9.5%
    expect(sparkleChance(i)).toBe(0.095);
  });
  it("treats a record from before weather days as none", () => {
    expect(plotSparkleInput({ record: { first10Days: 0 }, mutations: [] }, account).weatherDays).toBe(0);
  });
  it("counts the harvests left until the sure one", () => {
    expect(sparklePityLeft(0)).toBe(SPARKLE.pity);
    expect(sparklePityLeft(SPARKLE.pity - 1)).toBe(1);
    expect(sparklePityLeft(SPARKLE.pity + 5)).toBe(1);
  });
});

describe("sparkle crops are kept out of the factory", () => {
  it("never counts a sparkle crop as a recipe input", () => {
    const stock = [
      { item_id: "sparkle:radish:normal:100", qty: 2 },
      { item_id: "crop:radish:gold:100", qty: 1 },
    ];
    expect(stockOf({ crop: "radish", qty: 1 }, stock)).toBe(1);
  });
});

describe("the one hint (G7 SPK S3-3)", () => {
  const growing = { ready: false, untracked: false };
  it("a growing crop: first 10 minutes, then a Perfect day, then the streak, then the pat", () => {
    expect(sparkleHint(none, growing)).toBe("hintFirst10");
    expect(sparkleHint({ ...none, first10Days: 1 }, growing)).toBe("hintPerfect");
    expect(sparkleHint({ ...none, first10Days: 1, perfect: true }, growing)).toBe("hintStreak");
    expect(sparkleHint({ ...none, first10Days: 1, perfect: true, streak: 7 }, growing)).toBe("hintDust");
    expect(
      sparkleHint({ ...none, first10Days: 1, perfect: true, streak: 7, dust: true }, growing),
    ).toBeNull();
  });
  it("a ripe crop has stopped growing: only what counts at harvest", () => {
    expect(sparkleHint(none, { ready: true, untracked: false })).toBe("hintStreak");
    expect(sparkleHint({ ...none, streak: 9 }, { ready: true, untracked: false })).toBe("hintDust");
  });
  it("an untracked block's plot has no first 10 minutes to suggest", () => {
    expect(sparkleHint(none, { ready: false, untracked: true })).toBe("hintPerfect");
  });
  it("nothing when the next harvest is sure", () => {
    expect(sparkleHint({ ...none, sincePity: SPARKLE.pity - 1 }, growing)).toBeNull();
  });
});
