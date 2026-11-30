import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import {
  DEFAULT_PUSH_PREFS,
  inQuietHours,
  planPushes,
  progressBar,
  type PushBlock,
  type PushMode,
} from "@/lib/push/schedule";
import { pushText, type PushT } from "@/lib/push/text";

const TZ = "Asia/Bangkok";
/** Bangkok wall time on 12 Nov 2026 (UTC+7). */
const bkk = (h: number, m = 0, d = 12) => new Date(Date.UTC(2026, 10, d, h - 7, m));
const blocks: PushBlock[] = [
  { key: "wake", start: bkk(7), end: bkk(8), first10: null },
  { key: "focus", start: bkk(8), end: bkk(9, 30), first10: "Open the thesis doc" },
  { key: "work", start: bkk(9, 30), end: bkk(18), first10: null },
  { key: "free", start: bkk(18), end: bkk(21), first10: null },
  { key: "down", start: bkk(21), end: bkk(22, 30), first10: null },
  { key: "sleep", start: bkk(22, 30), end: bkk(7, 0, 13), first10: null },
];
const plan = (now: Date, prefs = DEFAULT_PUSH_PREFS) =>
  planPushes({ day: "2026-11-12", nextDay: "2026-11-13", blocks, prefs, tz: TZ, now });

describe("push schedule (M11, SPEC §9)", () => {
  it("Balanced (default): block starts but Free, a first-10 nudge, 10 min left on long blocks, Night, 'I'm up'", () => {
    expect(plan(bkk(6)).map((p) => [p.kind, p.ref, p.fireAt.toISOString()])).toEqual([
      ["wake", "wake:2026-11-12", bkk(7, 10).toISOString()],
      ["block_start", "block_start:2026-11-12:focus", bkk(8).toISOString()],
      ["first10", "first10:2026-11-12:focus", bkk(8, 10).toISOString()],
      ["ending", "ending:2026-11-12:focus", bkk(9, 20).toISOString()],
      ["block_start", "block_start:2026-11-12:work", bkk(9, 30).toISOString()],
      ["ending", "ending:2026-11-12:work", bkk(17, 50).toISOString()],
      ["night", "night:2026-11-12", bkk(21).toISOString()],
      ["wake", "wake:2026-11-13", bkk(7, 10, 13).toISOString()],
    ]);
  });

  it("only future ones; turned-off kinds are left out", () => {
    expect(plan(bkk(20)).map((p) => p.kind)).toEqual(["night", "wake"]);
    expect(
      plan(bkk(6), { ...DEFAULT_PUSH_PREFS, block_start: false, first10: false, ending: false }).map(
        (p) => p.kind,
      ),
    ).toEqual(["wake", "night", "wake"]);
  });

  it("quiet hours (may wrap midnight) drop pushes inside them", () => {
    const q = { quietStart: "20:30", quietEnd: "07:30" };
    expect(inQuietHours(bkk(21), q, TZ)).toBe(true);
    expect(inQuietHours(bkk(7, 10, 13), q, TZ)).toBe(true);
    expect(inQuietHours(bkk(7, 30, 13), q, TZ)).toBe(false);
    expect(inQuietHours(bkk(12), { quietStart: "12:00", quietEnd: "13:00" }, TZ)).toBe(true);
    expect(inQuietHours(bkk(12), { quietStart: null, quietEnd: "13:00" }, TZ)).toBe(false);
    expect(plan(bkk(6), { ...DEFAULT_PUSH_PREFS, ...q }).map((p) => p.kind)).toEqual([
      "block_start",
      "first10",
      "ending",
      "block_start",
      "ending",
    ]);
  });

  it("G7 R-M11-2: re-planned after the wake target (Today flips there), today's 'I'm up' reminder stays", () => {
    // 07:05: the wake target passed, "I'm up" not pressed; the reminder at 07:10 must still be planned.
    const refs = plan(bkk(7, 5)).map((p) => p.ref);
    expect(refs).toContain("wake:2026-11-12");
    expect(refs).toContain("wake:2026-11-13");
    // Once it's past, it isn't planned again.
    expect(plan(bkk(7, 15)).map((p) => p.ref)).not.toContain("wake:2026-11-12");
  });

  it("G7 R-M11-8: Vacation/Sick days get no block nudges (wake and Night ritual still follow the plan)", () => {
    const kinds = planPushes({
      day: "2026-11-12",
      nextDay: "2026-11-13",
      blocks,
      prefs: DEFAULT_PUSH_PREFS,
      tz: TZ,
      now: bkk(6),
      mode: "vacation",
    }).map((p) => p.kind);
    expect(kinds).not.toContain("block_start");
    expect(kinds).not.toContain("first10");
  });

  it("no first-10 nudge when the block is shorter than the nudge delay", () => {
    const short: PushBlock[] = [{ key: "gradation", start: bkk(10), end: bkk(10, 5), first10: "Stretch" }];
    expect(
      planPushes({
        day: "2026-11-12",
        nextDay: "2026-11-13",
        blocks: short,
        prefs: DEFAULT_PUSH_PREFS,
        tz: TZ,
        now: bkk(6),
      }).map((p) => p.kind),
    ).toEqual(["block_start"]);
  });
});

describe("Block Clock (Minnie OK 2026-11-30): now, until when, what's next", () => {
  const inMode = (mode: PushMode, now = bkk(6)) => plan(now, { ...DEFAULT_PUSH_PREFS, mode });
  it("calm: the anchors and Focus starting only", () => {
    expect(inMode("calm").map((p) => p.ref)).toEqual([
      "wake:2026-11-12",
      "block_start:2026-11-12:focus",
      "night:2026-11-12",
      "wake:2026-11-13",
    ]);
  });
  it("full: Free too, and halfway through blocks of 2 h or more", () => {
    const full = inMode("full").map((p) => [p.ref, p.fireAt.toISOString()]);
    expect(full).toContainEqual(["block_start:2026-11-12:free", bkk(18).toISOString()]);
    expect(full).toContainEqual(["ending:2026-11-12:free", bkk(20, 50).toISOString()]);
    expect(full).toContainEqual(["halfway:2026-11-12:work", bkk(13, 45).toISOString()]);
    expect(full).toContainEqual(["halfway:2026-11-12:free", bkk(19, 30).toISOString()]);
    expect(full.map(([r]) => r)).not.toContain("halfway:2026-11-12:focus"); // 90 min
  });
  it("one notification per change: a block's start carries the end of the block before it", () => {
    const starts = inMode("balanced").filter((p) => p.kind === "block_start");
    expect(starts.map((p) => [p.block, p.prev])).toEqual([
      ["focus", null], // after Wake: Wake has its own anchor
      ["work", "focus"],
    ]);
  });
  it("10 min left: with how far along, and what's next", () => {
    const e = inMode("balanced").find((p) => p.ref === "ending:2026-11-12:focus")!;
    expect(e.next).toEqual({ key: "work", start: bkk(9, 30), end: bkk(18) });
    expect(e.progress).toBeCloseTo(80 / 90, 6);
    expect(progressBar(e.progress!)).toBe("▰▰▰▰▰▰▰▰▰▱");
    // The last block before Down Time says Down Time is next.
    const full = inMode("full").find((p) => p.ref === "ending:2026-11-12:free")!;
    expect(full.next?.key).toBe("down");
  });
  it("only blocks of an hour or more get '10 min left'", () => {
    const b: PushBlock[] = [
      { key: "focus", start: bkk(8), end: bkk(8, 59), first10: null },
      { key: "work", start: bkk(8, 59), end: bkk(10), first10: null },
    ];
    const kinds = planPushes({
      day: "2026-11-12",
      nextDay: "2026-11-13",
      blocks: b,
      prefs: DEFAULT_PUSH_PREFS,
      tz: TZ,
      now: bkk(6),
    })
      .filter((p) => p.kind === "ending")
      .map((p) => p.block);
    expect(kinds).toEqual(["work"]);
  });
  it("one at a time: a nudge right before the next block starts is left out", () => {
    const b: PushBlock[] = [
      { key: "focus", start: bkk(8), end: bkk(8, 15), first10: "Read" },
      { key: "work", start: bkk(8, 15), end: bkk(9), first10: null },
    ];
    expect(
      planPushes({
        day: "2026-11-12",
        nextDay: "2026-11-13",
        blocks: b,
        prefs: DEFAULT_PUSH_PREFS,
        tz: TZ,
        now: bkk(6),
      }).map((p) => p.kind),
    ).toEqual(["block_start", "block_start"]);
  });
  it("the words, in English and Thai", () => {
    const words = (messages: typeof en, locale: string) => {
      const t = createTranslator({ locale, messages, namespace: "push" }) as unknown as PushT;
      const names = createTranslator({ locale, messages, namespace: "blocks" }) as unknown as PushT;
      const blockName = (k: string) => names(`name.${k}`);
      return inMode("balanced").map((p) =>
        pushText(p, { t, blockName, tz: TZ, first10: p.block === "focus" ? "Open the thesis doc" : null }),
      );
    };
    const e = words(en, "en");
    expect(e[1]).toEqual({ title: "Focus · until 09:30", body: "First 10 min: Open the thesis doc" });
    expect(e[3]).toEqual({ title: "Focus: 10 min left", body: "▰▰▰▰▰▰▰▰▰▱ Next: Work 09:30–18:00" });
    expect(e[4]!.title).toBe("Focus done → Work until 18:00");
    const t = words(th as typeof en, "th");
    expect(t[3]!.body).toContain("ต่อไป");
    expect(t[3]!.title).toContain("เหลือ 10 นาที");
  });
});
