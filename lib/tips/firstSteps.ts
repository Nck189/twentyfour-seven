import { FIRST_STEPS, FIRST_STEPS_DAYS, type FirstStep } from "@/content/firstSteps";

export type FirstStepsData = Partial<Record<FirstStep, boolean>> & { since?: string | null };

export type FirstStepsView = {
  /** The card is shown. */
  show: boolean;
  /** The step to do now (the first one not done, in day order). */
  next: FirstStep | null;
  done: FirstStep[];
  total: number;
};

/** What the First steps card shows: one step at a time, for a new account only. */
export function firstStepsView(data: FirstStepsData | null, now: Date): FirstStepsView {
  if (!data) return { show: false, next: null, done: [], total: FIRST_STEPS.length };
  const done = FIRST_STEPS.filter((s) => data[s] === true);
  const next = FIRST_STEPS.find((s) => data[s] !== true) ?? null;
  const since = data.since ? new Date(data.since).getTime() : NaN;
  const young = Number.isFinite(since) && now.getTime() - since < FIRST_STEPS_DAYS * 86_400_000;
  return { show: young && next !== null, next, done, total: FIRST_STEPS.length };
}
