import { describe, expect, it } from "vitest";
import { admin, anon, newUser } from "./helpers";

/** First steps with Som: what a new account has done, from server facts only. */
describe("first_steps()", () => {
  it("starts empty, and each step follows a server fact", async () => {
    const u = await newUser("steps");
    const steps = async () => (await u.client.rpc("first_steps")).data as Record<string, unknown>;
    expect(await steps()).toMatchObject({
      plant: false,
      first10: false,
      capsule: false,
      night: false,
      wake: false,
      harvest: false,
    });
    expect(typeof (await steps()).since).toBe("string");
    const today = new Date().toISOString().slice(0, 10);
    await admin()
      .from("plots")
      .update({ crop_id: "radish", planted_on: today })
      .eq("user_id", u.id)
      .eq("slot", "focus");
    await admin()
      .from("ticket_grants")
      .insert({ user_id: u.id, reason: "night", ref_date: today, amount: 1 });
    await admin().from("events").insert({ user_id: u.id, type: "harvest", payload: {} });
    expect(await steps()).toMatchObject({ plant: true, night: true, harvest: true, wake: false });
    // The step stays done after the harvest empties the plot (its planting is on record).
    await admin()
      .from("plots")
      .update({ crop_id: null, planted_on: null })
      .eq("user_id", u.id)
      .eq("slot", "focus");
    await admin().from("events").insert({ user_id: u.id, type: "seed_planted", payload: {} });
    expect((await steps()).plant).toBe(true);
    // A backfilled first-10 doesn't count: it has to be lived.
    await admin().from("block_logs").insert({
      user_id: u.id,
      date: today,
      block: "focus",
      first10_at: new Date().toISOString(),
      backfilled: true,
    });
    expect((await steps()).first10).toBe(false);
  });

  it("can't be faked or read by someone else", async () => {
    const u = await newUser("steps-fake");
    // The facts it reads are server-written: a person can't insert them.
    expect(
      (await u.client.from("events").insert({ user_id: u.id, type: "harvest", payload: {} })).error,
    ).not.toBeNull();
    expect(
      (await u.client.from("events").insert({ user_id: u.id, type: "gacha_pull", payload: {} })).error,
    ).not.toBeNull();
    expect(((await u.client.rpc("first_steps")).data as { harvest: boolean }).harvest).toBe(false);
    expect((await anon().rpc("first_steps")).data).toBeNull();
  });

  it("a Night ritual done late (no ticket) still counts; I'm up needs the on-time ticket (G7 TUT S3-2)", async () => {
    const u = await newUser("steps-night");
    const steps = async () => (await u.client.rpc("first_steps")).data as Record<string, unknown>;
    await admin()
      .from("events")
      .insert({ user_id: u.id, type: "night_ritual_completed", payload: { date: "2026-12-01" } });
    expect((await steps()).night).toBe(true);
    await admin()
      .from("ticket_grants")
      .insert({ user_id: u.id, reason: "sunrise", ref_date: "2026-12-01", amount: 1 });
    await admin().from("events").insert({ user_id: u.id, type: "gacha_pull", payload: {} });
    expect(await steps()).toMatchObject({ wake: true, capsule: true });
  });
});
