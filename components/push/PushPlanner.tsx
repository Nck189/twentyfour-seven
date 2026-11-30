"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { planPushes, type PushBlock } from "@/lib/push/schedule";
import { planItems, type PushT } from "@/lib/push/text";
import { usePush } from "@/lib/push/usePush";
import { addDays } from "@/lib/time";

/**
 * Uploads today's reminders (M11) whenever the day's blocks or the switches change, in the user's
 * language. Renders nothing. Only when this device has notifications on.
 */
export function PushPlanner({
  day,
  blocks,
  timezone,
  mode = "normal",
  primary = true,
}: {
  day: string;
  blocks: readonly PushBlock[];
  timezone: string;
  /** Vacation/Sick days get no block nudges (G7 R-M11-8). */
  mode?: "normal" | "vacation" | "sick";
  /**
   * The current day's planner. Only it falls back to the old upload before the migration: the old
   * function replaces every upcoming reminder, so tomorrow's planner falling back too would wipe
   * today's (G7 NOTI R2 S3-1).
   */
  primary?: boolean;
}) {
  const t = useTranslations("push");
  const names = useTranslations("blocks");
  const { state, prefs } = usePush();
  const last = useRef("");
  const key = blocks
    .map((b) => `${b.key}@${b.start.getTime()}-${b.end.getTime()}:${b.first10 ?? ""}`)
    .join("|");

  useEffect(() => {
    if (state !== "on" || !prefs) return;
    const sig = `${day}|${mode}|${key}|${JSON.stringify(prefs)}`;
    if (sig === last.current) return;
    last.current = sig;
    const plan = planPushes({
      day,
      nextDay: addDays(day, 1),
      blocks,
      prefs,
      tz: timezone,
      now: new Date(),
      mode,
    });
    const items = planItems(plan, {
      t: t as unknown as PushT,
      blockName: (k) => names(`name.${k}`),
      tz: timezone,
      first10: (k) => blocks.find((b) => b.key === k)?.first10 ?? null,
    });
    // Only this day's reminders are replaced: tomorrow's, planned by the server overnight, stay.
    void (async () => {
      const client = getSupabase();
      const r = await client.rpc("set_push_schedule", { p_items: items, p_day: day });
      // Before the Block Clock migration: the one-argument version, without the new kinds.
      if (r.error?.code === "PGRST202" && primary)
        await client.rpc("set_push_schedule", {
          p_items: items.filter((i) => i.kind !== "ending" && i.kind !== "halfway"),
        });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures the blocks
  }, [state, prefs, day, key, timezone, mode, primary]);

  return null;
}
