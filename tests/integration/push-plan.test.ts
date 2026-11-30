import { describe, expect, it } from "vitest";
import type { BlockSetting } from "@/content/blocks";
import { planUser, type PushProfile } from "@/lib/push/planUser";
import { addDays, localDate } from "@/lib/time";
import { DAY_PLAN_COLUMNS, type DayPlanRow, type TemplateRow } from "@/lib/today/day";
import { admin, newUser } from "./helpers";

/**
 * Block Clock: the server's nightly plan (app/api/push-plan does exactly this for each person with
 * a device): today's and tomorrow's reminders from a real account's rows, in its language.
 */
const PROFILE =
  "timezone, locale, push_block_start, push_first10, push_ending, push_mode, push_wake, push_night, push_quiet_start, push_quiet_end";

async function planFor(uid: string) {
  const [profile, settings, templates] = await Promise.all([
    admin().from("profiles").select(PROFILE).eq("user_id", uid).single(),
    admin().from("settings").select("blocks, gym_close_time").eq("user_id", uid).single(),
    admin().from("templates").select("*").eq("user_id", uid).order("sort"),
  ]);
  const p = profile.data as PushProfile;
  const today = localDate(new Date(), p.timezone || "Asia/Bangkok");
  const plans = await admin()
    .from("day_plans")
    .select(DAY_PLAN_COLUMNS)
    .eq("user_id", uid)
    .gte("date", addDays(today, -1))
    .lte("date", addDays(today, 3));
  return planUser({
    profile: p,
    blocks: settings.data!.blocks as BlockSetting[],
    templates: templates.data as TemplateRow[],
    dayPlans: (plans.data ?? []) as DayPlanRow[],
    gymClose: (settings.data!.gym_close_time as string | null)?.slice(0, 5),
    now: new Date(),
  });
}

describe("Block Clock: the server's nightly plan", () => {
  it("plans today and tomorrow from the account's own week, and saves each day on its own", async () => {
    const u = await newUser("push-night");
    const days = await planFor(u.id);
    expect(days).toHaveLength(2);
    const [today, tomorrow] = days;
    expect(tomorrow!.day).toBe(addDays(today!.day, 1));
    // Tomorrow is a whole planned day: its wake reminder and its Focus starting, in English.
    const t = tomorrow!.items;
    expect(t.some((i) => i.ref === `wake:${tomorrow!.day}`)).toBe(true);
    const focus = t.find((i) => i.ref === `block_start:${tomorrow!.day}:focus`);
    expect(focus?.title).toMatch(/^Focus · until \d\d:\d\d$/);
    for (const d of days) {
      const r = await admin().rpc("set_push_schedule_for", { p_user: u.id, p_items: d.items, p_day: d.day });
      expect(r.error).toBeNull();
    }
    const saved = (await u.client.from("push_schedule").select("ref, title")).data ?? [];
    expect(saved.map((s) => s.ref)).toContain(`block_start:${tomorrow!.day}:focus`);
  });

  it("follows the person's language, mode and tracked blocks", async () => {
    const u = await newUser("push-night-th");
    await admin().from("profiles").update({ locale: "th", push_mode: "calm" }).eq("user_id", u.id);
    const [, tomorrow] = await planFor(u.id);
    const kinds = new Set(tomorrow!.items.map((i) => i.kind));
    expect([...kinds].every((k) => ["wake", "night", "block_start"].includes(k))).toBe(true);
    const focus = tomorrow!.items.find((i) => i.ref.endsWith(":focus"));
    expect(focus?.title).toContain("ถึง");
    // Focus not tracked from tomorrow: calm has nothing for it.
    const blocks = (await admin().from("settings").select("blocks").eq("user_id", u.id).single()).data!
      .blocks as BlockSetting[];
    await admin()
      .from("settings")
      .update({
        blocks: blocks.map((b) =>
          b.key === "focus" ? { ...b, tracked_log: [{ from: "2020-01-01", tracked: false }] } : b,
        ),
      })
      .eq("user_id", u.id);
    const [, again] = await planFor(u.id);
    expect(again!.items.some((i) => i.ref.endsWith(":focus"))).toBe(false);
  });
});
