/**
 * The words of each notification (Block Clock, Minnie OK 2026-11-30), in the user's language:
 * shared by Today's planner and the server's nightly planner, so both write the same text.
 * Every one says what's now, how long, and what's next.
 */
import type { BlockKey } from "@/content/blocks";
import { formatTime } from "@/lib/format";
import { progressBar, type PlannedPush } from "./schedule";

/** A translator for the `push` namespace (next-intl's useTranslations or createTranslator). */
export type PushT = (key: string, values?: Record<string, string | number>) => string;

export function pushText(
  p: PlannedPush,
  o: {
    t: PushT;
    blockName: (k: BlockKey) => string;
    tz: string;
    /** This block's first 10 minutes, when it has one. */
    first10?: string | null;
  },
): { title: string; body: string } {
  const { t, blockName, tz } = o;
  const at = (d: Date) => formatTime(d, tz);
  const block = p.block ? blockName(p.block) : "";
  const end = p.end ? at(p.end) : "";
  const first10 = o.first10?.trim() || "";
  const bar = progressBar(p.progress ?? 0);
  const nextLine = p.next
    ? t("next", { block: blockName(p.next.key), start: at(p.next.start), end: at(p.next.end) })
    : "";
  let title: string;
  let body: string;
  switch (p.kind) {
    case "block_start":
      title = p.prev
        ? t("title.transition", { prev: blockName(p.prev), block, end })
        : t("title.block_start", { block, end });
      body = first10 ? t("body.first10Line", { first10 }) : t("body.block_start");
      break;
    case "first10":
      title = t("title.first10", { block });
      body = first10 ? t("body.first10Line", { first10 }) : t("body.first10");
      break;
    case "ending":
      title = t("title.ending", {
        block,
        n: Math.round(((p.end?.getTime() ?? 0) - p.fireAt.getTime()) / 60_000),
      });
      body = `${bar} ${nextLine || t("body.endingLast", { end })}`;
      break;
    case "halfway":
      title = t("title.halfway", { block });
      body = `${bar} ${t("body.halfway", { end })}`;
      break;
    default:
      title = t(`title.${p.kind}`, { block });
      body = t(`body.${p.kind}`);
  }
  return { title: title.slice(0, 80), body: body.slice(0, 200) };
}

/** The rows `set_push_schedule` takes, with their words. */
export type PushItem = {
  ref: string;
  kind: string;
  day: string;
  block: BlockKey | null;
  fire_at: string;
  title: string;
  body: string;
};

export function planItems(
  plan: readonly PlannedPush[],
  o: {
    t: PushT;
    blockName: (k: BlockKey) => string;
    tz: string;
    first10: (k: BlockKey) => string | null;
  },
): PushItem[] {
  return plan.map((p) => ({
    ref: p.ref,
    kind: p.kind,
    day: p.day,
    block: p.block,
    fire_at: p.fireAt.toISOString(),
    ...pushText(p, { ...o, first10: p.block ? o.first10(p.block) : null }),
  }));
}
