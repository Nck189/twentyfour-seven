"use server";

import { slotFits } from "@/lib/share/freebusy";
import { loadShare, TOKEN_RE } from "@/lib/share/server";
import { bookingPush } from "@/lib/push/booking";
import { adminClient } from "@/lib/supabase/admin";

export type AskResult = { ok: true } | { ok: false; reason: "notFree" | "tooMany" | "invalid" | "error" };

/**
 * A visitor asks for a slot (M12). The server recomputes the owner's free time and only sends the
 * request on when the whole slot lies inside one free interval (G7 R-M12-4); `request_slot` then
 * validates the text and rate-limits. The browser can't call either RPC itself.
 */
export async function askForSlot(input: {
  token: string;
  start: string;
  end: string;
  name: string;
  note: string;
}): Promise<AskResult> {
  const { token, name, note } = input ?? {};
  const start = new Date(input?.start);
  const end = new Date(input?.end);
  if (
    typeof token !== "string" ||
    !TOKEN_RE.test(token) ||
    typeof name !== "string" ||
    typeof note !== "string" ||
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime())
  )
    return { ok: false, reason: "invalid" };
  const share = await loadShare(token, new Date());
  if (!share) return { ok: false, reason: "invalid" };
  const day = slotFits(share.days, start, end);
  if (!day) return { ok: false, reason: "notFree" };
  const db = adminClient();
  if (!db) return { ok: false, reason: "error" };
  const { data: id, error } = await db.rpc("request_slot", {
    p_token: token,
    p_day: day,
    p_start: start.toISOString(),
    p_end: end.toISOString(),
    p_name: name,
    p_note: note,
  });
  if (!error) {
    await notifyOwner(db, String(id), name, start, end);
    return { ok: true };
  }
  if (error.code === "P0001") return { ok: false, reason: "tooMany" };
  if (error.code === "22023" || error.code === "P0002") return { ok: false, reason: "invalid" };
  return { ok: false, reason: "error" };
}

/**
 * Tell the owner (R-M12-11): one notification per request, in their language and timezone, after
 * their quiet hours. The request is already saved, so a failure here never fails the visitor.
 */
async function notifyOwner(
  db: NonNullable<ReturnType<typeof adminClient>>,
  id: string,
  name: string,
  start: Date,
  end: Date,
) {
  try {
    const req = await db.from("booking_requests").select("user_id, name").eq("id", id).maybeSingle();
    if (req.error || !req.data) return;
    const prof = await db
      .from("profiles")
      .select("locale, timezone, push_quiet_start, push_quiet_end")
      .eq("user_id", req.data.user_id)
      .maybeSingle();
    if (prof.error || !prof.data) return;
    const push = bookingPush({
      name: req.data.name ?? name,
      start,
      end,
      tz: prof.data.timezone ?? "Asia/Bangkok",
      locale: prof.data.locale,
      quietStart: prof.data.push_quiet_start,
      quietEnd: prof.data.push_quiet_end,
      now: new Date(),
    });
    await db.rpc("notify_booking", {
      p_id: id,
      p_title: push.title,
      p_body: push.body,
      p_fire_at: push.fireAt.toISOString(),
    });
  } catch {
    // The request stands; the owner still sees it in the inbox and on the More badge.
  }
}
