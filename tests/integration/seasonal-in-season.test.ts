import { describe, expect, it } from "vitest";
import { addDays, zonedInstant } from "@/lib/time";
import { admin, newUser } from "./helpers";

/**
 * Seasonal crops stay seasonal (STORY-R7, Minnie OK 2026-11-30, option a): a seasonal seed plants
 * only in its month, and a seasonal plant regrows only until its month ends. The harvest that
 * lands after the season is the last one, and the seed you kept waits for next year.
 */
const TZ = "Asia/Bangkok";
type U = Awaited<ReturnType<typeof newUser>>;
const clock = (u: U, today: string) =>
  admin().from("season_clock").upsert({ user_id: u.id, today }, { onConflict: "user_id" });
const seeds = async (u: U, crop: string) =>
  ((
    await admin()
      .from("inventory")
      .select("qty")
      .eq("user_id", u.id)
      .eq("item_id", `seed:${crop}`)
      .maybeSingle()
  ).data?.qty as number | undefined) ?? 0;

/** A Candle Lotus (3 success-days) planted 4 days ago, Wake kept on the 3 days since → ripe today. */
async function ripeLotus(u: U, slot = "wake") {
  const today: string = (await u.client.rpc("settle_days")).data.today;
  await admin()
    .from("plots")
    .update({ crop_id: "candle_lotus", planted_on: addDays(today, -4), harvested_on: null, state: "growing" })
    .eq("user_id", u.id)
    .eq("slot", slot);
  for (const k of [1, 2, 3]) {
    const d = addDays(today, -k);
    const at = zonedInstant(d, 7 * 60, TZ).toISOString();
    await admin().from("wake_events").upsert({
      user_id: u.id,
      date: d,
      target_wake: at,
      pressed_at: at,
      in_window: true,
      backfilled: false,
    });
  }
}

describe("seasonal crops stay seasonal (server)", () => {
  it("a seasonal seed plants only in its month; out of season the seed is kept", async () => {
    const u = await newUser("sis-plant");
    await admin().from("inventory").upsert({ user_id: u.id, item_id: "seed:candle_lotus", qty: 2 });
    await clock(u, "2026-12-03");
    const out = await u.client.rpc("plant_seed", { p_slot: "focus", p_crop: "candle_lotus" });
    expect(out.error?.code).toBe("22023");
    expect(out.error?.message).toBe("out of season");
    expect(await seeds(u, "candle_lotus")).toBe(2);
    // Any day of its month works, the market half included (the shop only sells days 1–14).
    await clock(u, "2026-11-28");
    const ok = await u.client.rpc("plant_seed", { p_slot: "focus", p_crop: "candle_lotus" });
    expect(ok.error).toBeNull();
    expect(await seeds(u, "candle_lotus")).toBe(1);
    // Next year's November is in season again.
    await clock(u, "2027-11-02");
    expect((await u.client.rpc("plant_seed", { p_slot: "work", p_crop: "candle_lotus" })).error).toBeNull();
    // Other crops don't care about the month.
    await clock(u, "2026-12-03");
    expect((await u.client.rpc("plant_seed", { p_slot: "free", p_crop: "radish" })).error).toBeNull();
  });

  it("in its month a seasonal plant regrows; after the month the harvest is the last one", async () => {
    const u = await newUser("sis-regrow");
    await clock(u, "2026-11-20");
    await ripeLotus(u);
    const inSeason = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(inSeason.error).toBeNull();
    expect(inSeason.data).toMatchObject({ crop: "candle_lotus", regrow: true });
    let plot = (await admin().from("plots").select("crop_id").eq("user_id", u.id).eq("slot", "wake").single())
      .data;
    expect(plot?.crop_id).toBe("candle_lotus");

    await clock(u, "2026-12-02");
    await ripeLotus(u);
    const last = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(last.error).toBeNull();
    expect(last.data).toMatchObject({ crop: "candle_lotus", regrow: false });
    plot = (
      await admin().from("plots").select("crop_id, state").eq("user_id", u.id).eq("slot", "wake").single()
    ).data;
    expect(plot).toMatchObject({ crop_id: null, state: "empty" });
  });

  it("ordinary regrowing crops still regrow in any month", async () => {
    const u = await newUser("sis-tomato");
    await clock(u, "2026-12-02");
    const today: string = (await u.client.rpc("settle_days")).data.today;
    await admin()
      .from("plots")
      .update({ crop_id: "tomato", planted_on: addDays(today, -3), state: "growing" })
      .eq("user_id", u.id)
      .eq("slot", "wake");
    for (const k of [1, 2]) {
      const d = addDays(today, -k);
      const at = zonedInstant(d, 7 * 60, TZ).toISOString();
      await admin().from("wake_events").upsert({
        user_id: u.id,
        date: d,
        target_wake: at,
        pressed_at: at,
        in_window: true,
        backfilled: false,
      });
    }
    const r = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ crop: "tomato", regrow: true });
  });

  it("SQL = TS: in season on every month for every crop", async () => {
    const { inSeasonOn } = await import("@/lib/game/seasonal");
    const crops = ["candle_lotus", "snow_strawberry", "tomato", "radish"];
    for (let m = 1; m <= 12; m++) {
      const day = `2026-${String(m).padStart(2, "0")}-10`;
      const r = await Promise.all(crops.map((c) => admin().rpc("_in_season", { p_crop: c, p_day: day })));
      crops.forEach((c, i) => expect([c, day, r[i]!.data]).toEqual([c, day, inSeasonOn(c, day)]));
    }
  });

  it("out of season the replace path refuses too: the old crop and the seed both stay", async () => {
    const u = await newUser("sis-replace");
    await admin().from("inventory").upsert({ user_id: u.id, item_id: "seed:snow_strawberry", qty: 1 });
    await clock(u, "2026-11-20");
    expect((await u.client.rpc("plant_seed", { p_slot: "focus", p_crop: "radish" })).error).toBeNull();
    const r = await u.client.rpc("plant_seed", {
      p_slot: "focus",
      p_crop: "snow_strawberry",
      p_replace: true,
    });
    expect(r.error?.message).toBe("out of season");
    expect(await seeds(u, "snow_strawberry")).toBe(1);
    const plot = (
      await admin().from("plots").select("crop_id").eq("user_id", u.id).eq("slot", "focus").single()
    ).data;
    expect(plot?.crop_id).toBe("radish");
    // In December, Snow Strawberry's month, it plants.
    await clock(u, "2026-12-05");
    expect(
      (await u.client.rpc("plant_seed", { p_slot: "focus", p_crop: "snow_strawberry", p_replace: true }))
        .error,
    ).toBeNull();
  });

  it("a plant left ripe past its season doesn't come back next year: its next harvest is still its last", async () => {
    const u = await newUser("sis-nextyear");
    // Planted last November, ripe and never harvested; harvested a year later, in November again.
    await clock(u, "2027-11-10");
    await ripeLotus(u);
    await admin().from("plots").update({ planted_on: "2026-11-05" }).eq("user_id", u.id).eq("slot", "wake");
    // Still ripe (a ready crop waits), and it gives one harvest, not a new season of regrowth.
    const r = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ crop: "candle_lotus", regrow: false });
    const same = await admin().rpc("_regrows_on", {
      p_crop: "candle_lotus",
      p_since: "2026-11-05",
      p_day: "2027-11-10",
    });
    expect(same.data).toBe(false);
    expect(
      (
        await admin().rpc("_regrows_on", {
          p_crop: "candle_lotus",
          p_since: "2027-11-02",
          p_day: "2027-11-10",
        })
      ).data,
    ).toBe(true);
  });

  it("SQL = TS: regrowth on every month for a planting in each month", async () => {
    const { regrowsOn } = await import("@/lib/game/seasonal");
    const checks: { crop: string; since: string; day: string }[] = [];
    for (const crop of ["candle_lotus", "snow_strawberry", "tomato", "radish"])
      for (const since of ["2026-11-03", "2026-12-20", "2025-11-30"])
        for (const day of ["2026-11-28", "2026-12-02", "2027-11-10", "2026-12-31"])
          checks.push({ crop, since, day });
    const r = await Promise.all(
      checks.map((c) => admin().rpc("_regrows_on", { p_crop: c.crop, p_since: c.since, p_day: c.day })),
    );
    checks.forEach((c, i) => expect([c, r[i]!.data]).toEqual([c, regrowsOn(c.crop, c.day, c.since)]));
  });
});
