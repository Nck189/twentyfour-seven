import { describe, expect, it } from "vitest";
import { addDays, zonedInstant } from "@/lib/time";
import { admin, newUser } from "./helpers";

/** Sparkle crops on the server (Minnie OK 2026-11-27): rolled at harvest, never on the client. */
const TZ = "Asia/Bangkok";
type U = Awaited<ReturnType<typeof newUser>>;
const gs = async (u: U) =>
  (await admin().from("game_state").select("*").eq("user_id", u.id).single()).data as {
    coins: number;
    harvests: number;
    sparkle_since: number;
    sparkle_dust: boolean;
    pat_on: string | null;
  };
const roll = (u: U, r: number) => admin().from("sparkle_test_rolls").upsert({ user_id: u.id, roll: r });

/** A radish planted 2 days ago with yesterday's Wake on time → ripe today. */
async function ripeRadish(u: U, slot = "wake") {
  const today: string = (await u.client.rpc("settle_days")).data.today;
  await admin()
    .from("plots")
    .update({ crop_id: "radish", planted_on: addDays(today, -2), state: "growing" })
    .eq("user_id", u.id)
    .eq("slot", slot);
  const d = addDays(today, -1);
  const at = zonedInstant(d, 7 * 60, TZ).toISOString();
  await admin()
    .from("wake_events")
    .upsert({ user_id: u.id, date: d, target_wake: at, pressed_at: at, in_window: true, backfilled: false });
  return today;
}

describe("sparkle crops (server)", () => {
  it("a low roll sparkles: stored as sparkle:…, first of its kind pays 20 coins once, the counters move", async () => {
    const u = await newUser("spk-yes");
    await roll(u, 0.001);
    await ripeRadish(u);
    const before = await gs(u);
    const r = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ sparkle: true, first_kind: true });
    expect((r.data as { item: string }).item).toMatch(/^sparkle:radish:/);
    const after = await gs(u);
    expect(after).toMatchObject({
      coins: before.coins + 20,
      harvests: before.harvests + 1,
      sparkle_since: 0,
    });
    expect((await u.client.from("sparkle_dex").select("crop_id, count")).data).toEqual([
      { crop_id: "radish", count: 1 },
    ]);
    // A second radish sparkle: no coins again, the count goes up.
    await ripeRadish(u);
    const r2 = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(r2.data).toMatchObject({ sparkle: true, first_kind: false });
    expect((await gs(u)).coins).toBe(after.coins);
    expect((await u.client.from("sparkle_dex").select("count").single()).data).toEqual({ count: 2 });
  });

  it("a high roll doesn't; the 40th harvest without one is sure; sparkles sell 3×", async () => {
    const u = await newUser("spk-pity");
    await ripeRadish(u);
    const r = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(r.data).toMatchObject({ sparkle: false, chance: 0.02 }); // the base: no first-10, weather or streak
    expect((await gs(u)).sparkle_since).toBe(1);
    await admin().from("game_state").update({ sparkle_since: 39 }).eq("user_id", u.id);
    await ripeRadish(u);
    const p = await u.client.rpc("harvest_plot", { p_slot: "wake" });
    expect(p.data).toMatchObject({ sparkle: true, chance: 1 });
    const item = (p.data as { item: string }).item;
    const plain = (r.data as { item: string }).item;
    const shelf = (await u.client.rpc("market_status")).data as { shelf: { item: string; price: number }[] };
    const price = (id: string) => shelf.shelf.find((s) => s.item === id)?.price;
    expect(price(item)).toBe(3 * price(plain)!);
  });

  it("the merchant takes one sparkle for 100 coins on its days only, once; never on other days", async () => {
    // Make accounts until one has the merchant today and one hasn't (about 1 in 3 days each).
    let on: { u: U; today: string } | null = null;
    let off: { u: U; today: string } | null = null;
    for (let i = 0; i < 40 && (!on || !off); i++) {
      const u = await newUser(`spk-order-${i}`);
      const today: string = (await u.client.rpc("settle_days")).data.today;
      const isDay = (await admin().rpc("_sparkle_order_day", { uid: u.id, d: today })).data as boolean;
      if (isDay && !on) on = { u, today };
      if (!isDay && !off) off = { u, today };
    }
    expect(on && off).toBeTruthy();
    for (const x of [on!, off!])
      await admin()
        .from("inventory")
        .insert({ user_id: x.u.id, item_id: "sparkle:radish:normal:100", qty: 2 });
    // Not today: no order, and asking is refused.
    expect(
      ((await off!.u.client.rpc("market_status")).data as { sparkle_order: unknown }).sparkle_order,
    ).toBeNull();
    expect((await off!.u.client.rpc("deliver_sparkle_order")).error?.message).toBe("no order today");
    // Today: one sparkle for 100 coins, once.
    const u = on!.u;
    expect(
      ((await u.client.rpc("market_status")).data as { sparkle_order: unknown }).sparkle_order,
    ).toMatchObject({
      coins: 100,
      done: false,
    });
    const coins = (await gs(u)).coins;
    const d = await u.client.rpc("deliver_sparkle_order");
    expect(d.error).toBeNull();
    expect(d.data).toMatchObject({ earned: 100, item: "sparkle:radish:normal:100" });
    expect((await gs(u)).coins).toBe(coins + 100);
    expect((await u.client.rpc("deliver_sparkle_order")).error?.message).toBe("already delivered");
    expect(
      ((await u.client.rpc("market_status")).data as { sparkle_order: unknown }).sparkle_order,
    ).toMatchObject({
      done: true,
    });
    const left = (
      await admin()
        .from("inventory")
        .select("qty")
        .eq("user_id", u.id)
        .eq("item_id", "sparkle:radish:normal:100")
        .single()
    ).data;
    expect(left).toEqual({ qty: 1 });
  });

  it("daily and seasonal orders never take a sparkle crop", async () => {
    const u = await newUser("spk-orders");
    const ms = (await u.client.rpc("market_status")).data as {
      orders: { slot: number; crop: string; qty: number }[];
    };
    const o = ms.orders[0]!;
    // Plenty of that crop, but only as sparkles.
    await admin()
      .from("inventory")
      .insert({ user_id: u.id, item_id: `sparkle:${o.crop}:normal:100`, qty: o.qty + 5 });
    expect((await u.client.rpc("deliver_order", { p_slot: o.slot })).error).not.toBeNull();
    expect((await u.client.rpc("deliver_seasonal_order")).error).not.toBeNull();
    const inv = (
      await admin().from("inventory").select("item_id, qty").eq("user_id", u.id).like("item_id", "sparkle:%")
    ).data;
    expect(inv).toEqual([{ item_id: `sparkle:${o.crop}:normal:100`, qty: o.qty + 5 }]);
  });

  it("events only the server writes can't be written by a client (G7 SPK S3-1)", async () => {
    const u = await newUser("spk-events");
    for (const type of [
      "som_patted",
      "sparkle_order_delivered",
      "block_tracked_set",
      "decor_placed",
      "decor_stored",
      "invite_claimed",
      "invite_link_created",
      "invite_paid",
    ]) {
      const { error } = await u.client.from("events").insert({ user_id: u.id, type, payload: {} });
      expect(error, type).not.toBeNull();
    }
    // A client event still goes in.
    expect(
      (await u.client.from("events").insert({ user_id: u.id, type: "tip_dismissed", payload: {} })).error,
    ).toBeNull();
  });

  it("the morning pat: needs a live I'm up today, once a day; gives dust or 5 coins", async () => {
    const u = await newUser("spk-pat");
    expect((await u.client.rpc("pat_som")).error?.message).toBe("press I'm up first");
    const today: string = (await u.client.rpc("settle_days")).data.today;
    const at = zonedInstant(today, 7 * 60, TZ).toISOString();
    await admin().from("wake_events").insert({
      user_id: u.id,
      date: today,
      target_wake: at,
      pressed_at: at,
      in_window: true,
      backfilled: false,
    });
    const before = await gs(u);
    // newUser's test roll (0.9999) is a coins day.
    const r = await u.client.rpc("pat_som");
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ already: false, gift: "coins", coins: 5 });
    const after = await gs(u);
    expect(after).toMatchObject({ sparkle_dust: false, coins: before.coins + 5 });
    expect((await u.client.rpc("pat_som")).data).toMatchObject({ already: true });
    // A dust day (roll < 30%): no coins, and the next harvest gets +2%.
    const v = await newUser("spk-pat-dust");
    await admin().from("sparkle_test_rolls").upsert({ user_id: v.id, roll: 0.1 });
    const vToday: string = (await v.client.rpc("settle_days")).data.today;
    const vAt = zonedInstant(vToday, 7 * 60, TZ).toISOString();
    await admin().from("wake_events").insert({
      user_id: v.id,
      date: vToday,
      target_wake: vAt,
      pressed_at: vAt,
      in_window: true,
      backfilled: false,
    });
    const vBefore = await gs(v);
    expect((await v.client.rpc("pat_som")).data).toMatchObject({ gift: "dust", coins: 0 });
    expect(await gs(v)).toMatchObject({ sparkle_dust: true, coins: vBefore.coins });
    // Dust already waiting (G7 SPK S3-2): a dust roll pays the coins instead of nothing.
    await admin()
      .from("game_state")
      .update({ pat_on: addDays(vToday, -1) })
      .eq("user_id", v.id);
    expect((await v.client.rpc("pat_som")).data).toMatchObject({ gift: "coins", coins: 5 });
    expect(await gs(v)).toMatchObject({ sparkle_dust: true, coins: vBefore.coins + 5 });
    // Clients can't write the counters or the dex.
    await u.client.from("game_state").update({ sparkle_since: 39, harvests: 999 }).eq("user_id", u.id);
    expect((await gs(u)).harvests).toBe(after.harvests);
    await u.client.from("sparkle_dex").insert({ user_id: u.id, crop_id: "pumpkin", first_on: today });
    expect((await admin().from("sparkle_dex").select("*").eq("user_id", u.id)).data).toEqual([]);
  });
});
