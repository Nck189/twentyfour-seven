import { SPARKLE } from "@/content/game";

/** What the sparkle chance is built from (rule mirrored in SQL `_sparkle_chance`). */
export type SparkleInput = {
  first10Days: number;
  weatherDays: number;
  /** The crop grew through a Perfect day (rainbow weather). */
  perfect: boolean;
  streak: number;
  /** Harvests ever (Som's green thumb). */
  harvests: number;
  /** Sparkle dust is waiting (from the morning pat). */
  dust: boolean;
  /** Harvests since the last sparkle. */
  sincePity: number;
};

export type SparklePart = {
  key: "base" | "first10" | "weather" | "perfect" | "streak" | "thumb" | "dust";
  add: number;
  n?: number;
};

/** Each part of the chance, for the one-line breakdown; zero parts are left out (but base). */
export function sparkleParts(i: SparkleInput): SparklePart[] {
  const thumb = Math.min(SPARKLE.thumbMax, Math.floor(i.harvests / SPARKLE.thumbEvery) * SPARKLE.thumbStep);
  const parts: SparklePart[] = [
    { key: "base", add: SPARKLE.base },
    { key: "first10", add: i.first10Days * SPARKLE.perFirst10Day, n: i.first10Days },
    { key: "weather", add: i.weatherDays * SPARKLE.perWeatherDay, n: i.weatherDays },
    { key: "perfect", add: i.perfect ? SPARKLE.perfect : 0 },
    { key: "streak", add: i.streak >= SPARKLE.streakMin ? SPARKLE.streak : 0, n: i.streak },
    { key: "thumb", add: thumb, n: Math.floor(i.harvests / SPARKLE.thumbEvery) },
    { key: "dust", add: i.dust ? SPARKLE.dust : 0 },
  ];
  return parts.filter((p) => p.key === "base" || p.add > 0);
}

/** Chance (0..1) the next harvest of this crop sparkles; 1 once the pity is reached. */
export function sparkleChance(i: SparkleInput): number {
  if (i.sincePity >= SPARKLE.pity - 1) return 1;
  const sum = sparkleParts(i).reduce((a, p) => a + p.add, 0);
  return Math.min(SPARKLE.cap, Math.round(sum * 1000) / 1000);
}

/** The account-wide parts of the chance (game_state on the server). */
export type SparkleAccount = Pick<SparkleInput, "streak" | "harvests" | "dust" | "sincePity">;

/**
 * The chance input for one plot, from what it grew through (the same counts the server's
 * `_plot_harvest` returns: first-10 days, weather days, a rainbow from a Perfect day).
 */
export function plotSparkleInput(
  plot: { record: { first10Days: number; weatherDays?: number }; mutations: readonly string[] },
  account: SparkleAccount,
): SparkleInput {
  return {
    ...account,
    first10Days: plot.record.first10Days,
    weatherDays: plot.record.weatherDays ?? 0,
    perfect: plot.mutations.includes("rainbow"),
  };
}

/** Harvests left until the sure one (the pity), counting the next harvest. */
export function sparklePityLeft(sincePity: number): number {
  return Math.max(1, SPARKLE.pity - sincePity);
}

export type SparkleHint = "hintFirst10" | "hintPerfect" | "hintStreak" | "hintDust";

/**
 * The one thing that would raise this plot's chance most, if any (G7 SPK S3-3). A ripe crop has
 * stopped growing, so only what counts at harvest is suggested (the streak, the morning pat's
 * dust); an untracked block's plot has no first 10 minutes to do.
 */
export function sparkleHint(
  i: SparkleInput,
  plot: { ready: boolean; untracked: boolean },
): SparkleHint | null {
  if (sparkleChance(i) >= 1) return null;
  if (!plot.ready) {
    if (!plot.untracked && i.first10Days === 0) return "hintFirst10";
    if (!i.perfect) return "hintPerfect";
  }
  if (i.streak < SPARKLE.streakMin) return "hintStreak";
  if (!i.dust) return "hintDust";
  return null;
}
