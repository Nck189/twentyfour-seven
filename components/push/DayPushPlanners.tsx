"use client";

import { untrackedOn } from "@/content/blocks";
import { addDays } from "@/lib/time";
import { timelineFor, type DayContext } from "@/lib/today/day";
import { PushPlanner } from "./PushPlanner";

/**
 * Today's and tomorrow's reminders from a day context (Block Clock): where a plan can change
 * outside Today (the Plan tab), so an edit there re-plans its notifications at once instead of
 * waiting for Today or the nightly run (G7 NOTI S3-5). Renders nothing.
 */
export function DayPushPlanners({ ctx, today }: { ctx: DayContext; today: string }) {
  return (
    <>
      {[today, addDays(today, 1)].map((day) => {
        const tl = timelineFor(ctx, day);
        const skip = untrackedOn(ctx.blocks, day);
        return (
          <PushPlanner
            key={day}
            day={day}
            blocks={tl.blocks.filter((b) => !skip.includes(b.key))}
            timezone={ctx.timezone}
            mode={tl.mode}
            primary={day === today}
          />
        );
      })}
    </>
  );
}
