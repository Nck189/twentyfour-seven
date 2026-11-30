import { NextResponse, type NextRequest } from "next/server";
import type { BlockSetting } from "@/content/blocks";
import { planUser, type PushProfile } from "@/lib/push/planUser";
import { adminClient } from "@/lib/supabase/admin";
import { addDays, localDate } from "@/lib/time";
import { DAY_PLAN_COLUMNS, type DayPlanRow, type TemplateRow } from "@/lib/today/day";

/**
 * Nightly push plan (Vercel cron, Block Clock): for everyone with a device, today's and tomorrow's
 * reminders, so they come even on days the app isn't opened (Minnie 2026-11-30: "ใช้ชีวิตไปเรื่อยๆ
 * ก้ลืมกดแอป"). Today still re-plans its own day when opened (a stretched block, a new plan).
 */
export const maxDuration = 60;

const PROFILE =
  "timezone, locale, push_block_start, push_first10, push_ending, push_mode, push_wake, push_night, push_quiet_start, push_quiet_end";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // Fail closed: without a configured secret nobody may call this.
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const admin = adminClient();
  if (!admin) return NextResponse.json({ ok: false, error: "no service key" }, { status: 503 });
  const users = await admin.rpc("push_planner_users");
  if (users.error) return NextResponse.json({ ok: false, error: users.error.message }, { status: 500 });
  const now = new Date();
  let planned = 0;
  let failed = 0;
  for (const uid of (users.data ?? []) as string[]) {
    try {
      const [profile, settings, templates] = await Promise.all([
        admin.from("profiles").select(PROFILE).eq("user_id", uid).single(),
        admin.from("settings").select("blocks, gym_close_time").eq("user_id", uid).single(),
        admin.from("templates").select("*").eq("user_id", uid).order("sort"),
      ]);
      if (profile.error || settings.error || templates.error)
        throw profile.error ?? settings.error ?? templates.error;
      const p = profile.data as PushProfile;
      const today = localDate(now, p.timezone || "Asia/Bangkok");
      const plans = await admin
        .from("day_plans")
        .select(DAY_PLAN_COLUMNS)
        .eq("user_id", uid)
        .gte("date", addDays(today, -1))
        .lte("date", addDays(today, 3));
      if (plans.error) throw plans.error;
      const days = planUser({
        profile: p,
        blocks: settings.data.blocks as BlockSetting[],
        templates: templates.data as TemplateRow[],
        dayPlans: plans.data as DayPlanRow[],
        gymClose: (settings.data.gym_close_time as string | null)?.slice(0, 5),
        now,
      });
      for (const d of days) {
        const r = await admin.rpc("set_push_schedule_for", { p_user: uid, p_items: d.items, p_day: d.day });
        if (r.error) throw r.error;
        planned += d.items.length;
      }
    } catch (e) {
      failed++;
      // One person's bad data never stops the others; the cause goes to the server log only.
      // eslint-disable-next-line no-console
      console.error("push plan failed for a user", e);
    }
  }
  return NextResponse.json({ ok: failed === 0, users: (users.data ?? []).length, planned, failed });
}
