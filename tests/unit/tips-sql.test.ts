import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TIP_IDS } from "@/content/tips";

/**
 * Existing accounts got every tip of the time marked seen by the M10 migration (the first 8). Tips
 * added later (the 2026-12-02 confusion audit) are shown to everyone once.
 */
describe("tips migration mirrors content/tips.ts", () => {
  it("M10 marked exactly the tips of its time as seen", () => {
    const sql = readFileSync("supabase/migrations/20261110000000_m10_weekly_review.sql", "utf8");
    const m = sql.match(/set tips_seen = array\[([^\]]*)\]/);
    expect(m).not.toBeNull();
    expect(m![1]!.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual(TIP_IDS.slice(0, 8));
  });
  it("the latest profiles_tips_seen_known constraint allows exactly the TIP_IDS", () => {
    const sql = readFileSync("supabase/migrations/20261202000000_first_steps.sql", "utf8");
    const m = sql.match(/check \(tips_seen <@ array\[([^\]]*)\]/);
    expect(m).not.toBeNull();
    expect(m![1]!.split(",").map((x) => x.trim().replace(/'/g, ""))).toEqual([...TIP_IDS]);
    expect(sql).toContain(`cardinality(tips_seen) <= ${TIP_IDS.length}`);
  });
});
