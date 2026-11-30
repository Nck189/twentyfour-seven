/**
 * First steps with Som (Minnie 2026-11-30: "ตอนนี้มันดูน่ากดข้ามๆอย่างเดียว"). The tutorial teaches
 * by doing: six real actions in the order a first day and a half goes, each checked from server
 * facts (`first_steps()`), each leading to the exact spot to do it. No new rewards: each step's
 * reward is the game's own (a Sunrise ticket, fertilizer, a new seed...).
 */
export const FIRST_STEPS = ["plant", "first10", "capsule", "night", "wake", "harvest"] as const;
export type FirstStep = (typeof FIRST_STEPS)[number];

/** Where "Show me" goes; `coach` lights up the thing to tap there. */
export const FIRST_STEP_HREF: Record<FirstStep, string> = {
  plant: "/farm?coach=plant",
  first10: "/today?coach=first10",
  capsule: "/farm?coach=capsule",
  night: "/today?coach=night",
  wake: "/today?coach=wake",
  harvest: "/farm?coach=harvest",
};

/** The card shows for a new account's first two weeks, until every step is done. */
export const FIRST_STEPS_DAYS = 14;
