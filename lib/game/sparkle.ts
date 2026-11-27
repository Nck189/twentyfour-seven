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
