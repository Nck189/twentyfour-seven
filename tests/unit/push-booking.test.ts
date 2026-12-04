import { describe, expect, it } from "vitest";
import { afterQuietHours, bookingPush } from "@/lib/push/booking";
import { urlFor } from "@/supabase/functions/push-send/deliver";

/** The new-request notification's words and timing (R-M12-11). */
const bkk = (iso: string) => new Date(`${iso}+07:00`);
const base = {
  name: "Ploy",
  start: bkk("2026-12-02T14:00:00"),
  end: bkk("2026-12-02T14:30:00"),
  tz: "Asia/Bangkok",
  quietStart: null,
  quietEnd: null,
  now: bkk("2026-11-30T10:00:00"),
};

describe("booking notification", () => {
  it("says who and when in the owner's language and timezone", () => {
    const en = bookingPush({ ...base, locale: "en" });
    expect(en.title).toBe("Ploy asked for a time");
    expect(en.body).toBe("Wed, Dec 2, 14:00–14:30. Tap to accept or decline.");
    expect(en.fireAt).toEqual(base.now);
    const th = bookingPush({ ...base, locale: "th" });
    expect(th.title).toBe("Ploy ขอนัดเวลา");
    expect(th.body).toContain("14:00–14:30");
    // Another timezone reads the same instant in its own clock.
    expect(bookingPush({ ...base, locale: "en", tz: "Europe/London" }).body).toContain("07:00–07:30");
  });

  it("a long name is cut, never the notification; limits fit the server's", () => {
    const p = bookingPush({ ...base, locale: "en", name: "ก".repeat(70) });
    expect([...p.title].length).toBeLessThanOrEqual(80);
    expect([...p.body].length).toBeLessThanOrEqual(200);
  });

  it("waits for quiet hours to end, across midnight too", () => {
    const quiet = { quietStart: "22:00", quietEnd: "07:00" };
    expect(afterQuietHours(bkk("2026-11-30T23:15:00"), quiet, base.tz)).toEqual(bkk("2026-12-01T07:00:00"));
    expect(afterQuietHours(bkk("2026-11-30T06:59:30"), quiet, base.tz)).toEqual(bkk("2026-11-30T07:00:00"));
    expect(afterQuietHours(bkk("2026-11-30T12:00:00"), quiet, base.tz)).toEqual(bkk("2026-11-30T12:00:00"));
    expect(bookingPush({ ...base, ...quiet, locale: "en", now: bkk("2026-11-30T23:15:00") }).fireAt).toEqual(
      bkk("2026-12-01T07:00:00"),
    );
  });

  it("a tap on it opens the requests inbox", () => {
    expect(urlFor("booking:0f8d")).toBe("/more/sharing#requests");
    expect(urlFor("block_start:2026-11-30:focus")).toBe("/today");
  });
});
