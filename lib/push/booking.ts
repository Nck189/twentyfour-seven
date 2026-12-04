/**
 * The notification for a new time request (R-M12-11): who asked and for when, in the owner's
 * language and timezone, held until quiet hours end. Pure: the share server action loads the
 * owner's profile and hands the result to `notify_booking`.
 */
import { createTranslator } from "next-intl";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import { inQuietHours, type PushPrefs } from "./schedule";

type BookingT = (key: string, values?: Record<string, string>) => string;

/** The first minute at or after `now` outside quiet hours (at most a day ahead). */
export function afterQuietHours(
  now: Date,
  prefs: Pick<PushPrefs, "quietStart" | "quietEnd">,
  tz: string,
): Date {
  let at = new Date(now.getTime());
  for (let i = 0; i < 24 * 60 && inQuietHours(at, prefs, tz); i++) {
    at = new Date(Math.floor(at.getTime() / 60_000) * 60_000 + 60_000);
  }
  return at;
}

export function bookingPush(input: {
  name: string;
  start: Date;
  end: Date;
  tz: string;
  locale: string | null;
  quietStart: string | null;
  quietEnd: string | null;
  now: Date;
}): { title: string; body: string; fireAt: Date } {
  const locale = input.locale === "th" ? "th" : "en";
  const messages = locale === "th" ? (th as typeof en) : en;
  const t = createTranslator({ locale, messages, namespace: "push.booking" }) as unknown as BookingT;
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: input.tz,
  }).format(input.start);
  const time = (d: Date) =>
    new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: input.tz,
    }).format(d);
  // Titles hold 80 characters on the server; a long name is cut, never the whole notification.
  const name = [...input.name].slice(0, 40).join("");
  return {
    title: [...t("title", { name })].slice(0, 80).join(""),
    body: [...t("body", { when: `${day}, ${time(input.start)}–${time(input.end)}` })].slice(0, 200).join(""),
    fireAt: afterQuietHours(input.now, input, input.tz),
  };
}
