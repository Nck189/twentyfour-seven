/**
 * The server's nightly push plan for one person (Block Clock, Minnie OK 2026-11-30): the same
 * engine and the same words as Today, so reminders come even on days the app isn't opened.
 * Pure: the cron route loads the rows and saves the result.
 */
import { createTranslator } from "next-intl";
import { untrackedOn, type BlockSetting } from "@/content/blocks";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import { addDays } from "@/lib/time";
import {
  currentDayDate,
  timelineFor,
  type DayContext,
  type DayPlanRow,
  type TemplateRow,
} from "@/lib/today/day";
import { PUSH_MODES, planPushes, type PushMode, type PushPrefs } from "./schedule";
import { planItems, type PushItem, type PushT } from "./text";

export type PushProfile = {
  timezone: string | null;
  locale: string | null;
  push_block_start: boolean;
  push_first10: boolean;
  push_ending: boolean;
  push_mode: string;
  push_wake: boolean;
  push_night: boolean;
  push_quiet_start: string | null;
  push_quiet_end: string | null;
};

export function prefsOf(p: PushProfile): PushPrefs {
  return {
    block_start: p.push_block_start,
    first10: p.push_first10,
    ending: p.push_ending,
    wake: p.push_wake,
    night: p.push_night,
    mode: (PUSH_MODES as readonly string[]).includes(p.push_mode) ? (p.push_mode as PushMode) : "balanced",
    booking: true,
    quietStart: p.push_quiet_start,
    quietEnd: p.push_quiet_end,
  };
}

/** Today's and tomorrow's reminders (each wake-day saved on its own). */
export function planUser(input: {
  profile: PushProfile;
  blocks: BlockSetting[];
  templates: TemplateRow[];
  dayPlans: DayPlanRow[];
  gymClose?: string;
  now: Date;
}): { day: string; items: PushItem[] }[] {
  const tz = input.profile.timezone || "Asia/Bangkok";
  const ctx: DayContext = {
    timezone: tz,
    blocks: input.blocks,
    templates: input.templates,
    dayPlans: Object.fromEntries(input.dayPlans.map((p) => [p.date, p])),
    gymClose: input.gymClose,
  };
  const locale = input.profile.locale === "th" ? "th" : "en";
  const messages = locale === "th" ? (th as typeof en) : en;
  const t = createTranslator({ locale, messages, namespace: "push" }) as unknown as PushT;
  const names = createTranslator({ locale, messages, namespace: "blocks" }) as unknown as PushT;
  const prefs = prefsOf(input.profile);
  const today = currentDayDate(ctx, input.now);
  return [today, addDays(today, 1)].map((day) => {
    const tl = timelineFor(ctx, day);
    const skip = untrackedOn(ctx.blocks, day);
    const blocks = tl.blocks.filter((b) => !skip.includes(b.key));
    const plan = planPushes({
      day,
      nextDay: addDays(day, 1),
      blocks,
      prefs,
      tz,
      now: input.now,
      mode: tl.mode,
    });
    return {
      day,
      items: planItems(plan, {
        t,
        blockName: (k) => names(`name.${k}`),
        tz,
        first10: (k) => blocks.find((b) => b.key === k)?.first10 ?? null,
      }),
    };
  });
}
