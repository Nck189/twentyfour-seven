import { describe, expect, it } from "vitest";
import { admin, newUser } from "./helpers";

/**
 * A notification for a new time request (R-M12-11): queued by the server (service role) for a
 * pending request of someone with a device, kept apart from the day's planned reminders and the
 * daily cap, and sent only while its own request still waits and the switch is on.
 */
const TZ = "Asia/Bangkok";
const localDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
function slot(h: number) {
  let start = new Date(Date.now() + h * 3_600_000);
  start.setUTCSeconds(0, 0);
  let end = new Date(start.getTime() + 30 * 60_000);
  if (localDay(start) !== localDay(new Date(end.getTime() - 1000))) {
    start = new Date(start.getTime() + 60 * 60_000);
    end = new Date(start.getTime() + 30 * 60_000);
  }
  return { p_day: localDay(start), p_start: start.toISOString(), p_end: end.toISOString() };
}
type U = Awaited<ReturnType<typeof newUser>>;
const device = (u: U) =>
  u.client.rpc("save_push_subscription", {
    p_endpoint: `https://fcm.googleapis.com/fcm/send/book-${u.id}`,
    p_p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    p_auth: "tBHItJI5svbpez7KI4CCXg",
  });
const due = async (uid: string) =>
  (((await admin().rpc("push_due", { p_limit: 500 })).data ?? []) as { user_id: string; ref: string }[])
    .filter((r) => r.user_id === uid)
    .map((r) => r.ref);
const ask = async (tok: string, h: number) => {
  const s = slot(h);
  const r = await admin().rpc("request_slot", { p_token: tok, ...s, p_name: "Ploy", p_note: "" });
  expect(r.error).toBeNull();
  return { id: r.data as string, ...s };
};
const notify = (id: string, fireAt = new Date().toISOString(), title = "Ploy asked for a time") =>
  admin().rpc("notify_booking", {
    p_id: id,
    p_title: title,
    p_body: "Tue 2 Dec, 14:00–14:30.",
    p_fire_at: fireAt,
  });

describe("time request notifications (server)", () => {
  it("one per pending request of someone with a device; due now; only the server can queue it", async () => {
    const u = await newUser("book-push");
    const tok = (await u.client.rpc("share_link", { p_rotate: false })).data as string;
    const r = await ask(tok, 3);
    // No device yet: nothing is queued.
    expect((await notify(r.id)).data).toBe(false);
    expect((await device(u)).error).toBeNull();
    expect((await notify(r.id)).data).toBe(true);
    expect((await notify(r.id)).data).toBe(true); // once per request (on conflict: kept)
    const rows = (await u.client.from("push_schedule").select("ref, kind, day, block")).data;
    expect(rows).toEqual([{ ref: `booking:${r.id}`, kind: "booking", day: r.p_day, block: null }]);
    expect(await due(u.id)).toEqual([`booking:${r.id}`]);
    expect(
      (await u.client.rpc("notify_booking", { p_id: r.id, p_title: "x", p_body: "", p_fire_at: null })).error
        ?.code,
    ).toBe("42501");
    expect((await notify(r.id, undefined, "")).error?.code).toBe("22023");
  });

  it("re-planning the day keeps it; the switch and answering stop it; the fire time is clamped", async () => {
    const u = await newUser("book-push-2");
    await device(u);
    const tok = (await u.client.rpc("share_link", { p_rotate: false })).data as string;
    const a = await ask(tok, 3);
    // Held by quiet hours: due later, so re-planning that day would have wiped it.
    await notify(a.id, new Date(Date.now() + 30 * 60_000).toISOString());
    expect((await u.client.rpc("set_push_schedule", { p_items: [], p_day: a.p_day })).error).toBeNull();
    expect((await u.client.from("push_schedule").select("ref")).data).toEqual([{ ref: `booking:${a.id}` }]);
    const b = await ask(tok, 4);
    await notify(b.id, new Date(Date.now() + 3 * 86_400_000).toISOString());
    const fire = (
      await u.client.from("push_schedule").select("fire_at").eq("ref", `booking:${b.id}`).single()
    ).data!.fire_at as string;
    expect(new Date(fire).getTime()).toBeLessThanOrEqual(Date.now() + 86_400_000 + 5_000);
    const c = await ask(tok, 5);
    await notify(c.id);
    expect(await due(u.id)).toContain(`booking:${c.id}`);
    await u.client.from("profiles").update({ push_booking: false }).eq("user_id", u.id);
    expect(await due(u.id)).not.toContain(`booking:${c.id}`);
    // Switched off: nothing new is queued either (G7 BOOK-2).
    const d = await ask(tok, 6);
    expect((await notify(d.id)).data).toBe(false);
    await u.client.from("profiles").update({ push_booking: true }).eq("user_id", u.id);
    for (const r of [a, b, c, d])
      expect((await u.client.rpc("answer_booking", { p_id: r.id, p_accept: false })).error).toBeNull();
    expect(await due(u.id)).not.toContain(`booking:${c.id}`);
    expect((await notify(c.id)).data).toBe(false);
  });

  it("G7 BOOK-1: answering one of two requests on the same day stops only its own notification", async () => {
    const u = await newUser("book-push-3");
    await device(u);
    const tok = (await u.client.rpc("share_link", { p_rotate: false })).data as string;
    const a = await ask(tok, 3);
    const b = await ask(tok, 3.6);
    expect(b.p_day).toBe(a.p_day);
    await notify(a.id);
    await notify(b.id);
    expect((await u.client.rpc("answer_booking", { p_id: a.id, p_accept: false })).error).toBeNull();
    const refs = await due(u.id);
    expect(refs).not.toContain(`booking:${a.id}`);
    expect(refs).toContain(`booking:${b.id}`);
  });

  it("G7 BOOK-2: requests never use up the day's reminder cap", async () => {
    const u = await newUser("book-push-4");
    await device(u);
    const day = slot(3).p_day;
    // 20 queued requests' notifications, more than one visitor could cause in a day.
    for (let i = 0; i < 20; i++) {
      const ins = await admin()
        .from("push_schedule")
        .insert({
          user_id: u.id,
          ref: `booking:00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          kind: "booking",
          day,
          fire_at: new Date(Date.now() + 60 * 60_000).toISOString(),
          title: "x",
          body: "",
        });
      expect(ins.error).toBeNull();
    }
    const at = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
    const items = (d: string, n: number, off: number) =>
      Array.from({ length: n }, (_, i) => ({
        ref: `block_start:${d}:r${off + i}`,
        kind: "block_start",
        day: d,
        block: null,
        fire_at: at(70 + off + i),
        title: "Focus",
        body: "",
      }));
    expect(
      (await u.client.rpc("set_push_schedule", { p_items: items(day, 24, 0), p_day: day })).error,
    ).toBeNull();
    const tomorrow = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(
      (await u.client.rpc("set_push_schedule", { p_items: items(tomorrow, 24, 100), p_day: tomorrow })).error,
    ).toBeNull();
  });
});
