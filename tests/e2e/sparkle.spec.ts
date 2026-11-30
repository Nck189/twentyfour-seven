import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalScroll, expectNoSeriousA11y, expectTouchTargets } from "../helpers/a11y";
import { setPrefs, signIn, uniqueEmail } from "../helpers/auth";
import { rest, setAllTemplates, setWakeMinutesAgo, userIdFor } from "../helpers/db";
import { dismissNightOffer, leaveAfterSignIn, wakeDay } from "../helpers/day";
import { IS_PROD_RUN } from "../helpers/env";
import { addDays, localDate, zonedInstant } from "@/lib/time";

/** Sparkle crops (Minnie OK 2026-11-27): the chance line, a sparkle harvest, the shelf, the pat. */
test.skip(IS_PROD_RUN, "creates dedicated users and sets test rolls");

const setRoll = (userId: string, roll: number) =>
  rest("sparkle_test_rolls", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({ user_id: userId, roll }),
  });

/** A radish in Focus that grew yesterday from a live check-in with its first 10 minutes. */
async function ripeRadish(page: Page) {
  const email = uniqueEmail("sparkle");
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, email);
  await leaveAfterSignIn(page);
  const id = await userIdFor(email);
  await setAllTemplates(id, "10:00");
  const today = wakeDay();
  const yesterday = addDays(today, -1);
  await rest(`plots?user_id=eq.${id}&slot=eq.focus`, {
    method: "PATCH",
    body: JSON.stringify({ crop_id: "radish", planted_on: addDays(today, -2), state: "growing" }),
  });
  await rest("block_logs", {
    method: "POST",
    body: JSON.stringify({
      user_id: id,
      date: yesterday,
      block: "focus",
      planned_start: zonedInstant(yesterday, 12 * 60, "Asia/Bangkok").toISOString(),
      started_at: zonedInstant(yesterday, 12 * 60 + 4, "Asia/Bangkok").toISOString(),
      first10_at: zonedInstant(yesterday, 12 * 60 + 14, "Asia/Bangkok").toISOString(),
    }),
  });
  return id;
}

test("SPK-1 the plot shows its sparkle chance; Why? says what it's made of, briefly", async ({ page }) => {
  await ripeRadish(page);
  await page.goto("/farm");
  await page.getByRole("button", { name: "Focus: Radish, ready to harvest" }).click();
  const sheet = page.getByRole("dialog", { name: "Focus" });
  // 2% base + 1% for the one first-10 day.
  const line = sheet.getByRole("button", { name: "Sparkle chance 3%" });
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await line.click();
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(sheet.getByRole("listitem").filter({ hasText: "Everyone starts at" })).toContainText("+2%");
  await expect(sheet.getByRole("listitem").filter({ hasText: "First 10 min on 1 day" })).toContainText("+1%");
  await expect(sheet.getByText("Up to 15%.")).toBeVisible();
  // Ripe: it has stopped growing, so the hint is what still counts at harvest (G7 SPK S3-3).
  await expect(sheet.getByText("Keep a 7-day streak: +1%.")).toBeVisible();
  await expect(sheet.getByText("A Perfect day while it grows: +2%.")).toHaveCount(0);
  await expectNoSeriousA11y(page);
  await expectTouchTargets(page);
  await expectNoHorizontalScroll(page);
});

test("SPK-2 a sparkle harvest: the moment says 3x and the dex coins; the shelf names it; the merchant can take it", async ({
  page,
}) => {
  const id = await ripeRadish(page);
  await setRoll(id, 0); // this harvest sparkles (tests run with animations off: see setPrefs)
  await page.goto("/farm");
  const [{ coins }] = (await rest(`game_state?user_id=eq.${id}&select=coins`)) as { coins: number }[];
  await page.getByRole("button", { name: "Focus: Radish, ready to harvest" }).click();
  await page.getByRole("dialog", { name: "Focus" }).getByRole("button", { name: "Harvest" }).click();
  // With motion off the sparkle moment still shows, standing still.
  await expect(page.getByText("Sparkle Radish!", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Sells for \d+ coins at the market \(3×\)$/)).toBeVisible();
  await expect(page.getByText("New in your sparkle dex: +20 coins", { exact: true })).toBeVisible();
  // Screen readers hear the whole moment (the visible lines sit inside the Close button, G7 S4-9).
  await expect(page.getByRole("status").filter({ hasText: "Sparkle Radish!" })).toContainText(
    "New in your sparkle dex: +20 coins",
  );
  expect(await rest(`inventory?user_id=eq.${id}&item_id=like.sparkle:*&select=item_id,qty`)).toEqual([
    // Prismatic: its one growing day had its first 10 minutes.
    { item_id: "sparkle:radish:prismatic:100", qty: 1 },
  ]);
  expect(((await rest(`game_state?user_id=eq.${id}&select=coins`)) as { coins: number }[])[0]!.coins).toBe(
    coins + 20,
  );
  const shop = page.getByRole("region", { name: "Shop" });
  await expect(shop.getByRole("listitem", { name: "Sparkle Radish", exact: true })).toBeVisible();
  // The travelling merchant comes about one day in three: when he's here, one tap sells it to him.
  const merchant = shop.getByRole("region", { name: "Travelling merchant" });
  if (await merchant.isVisible()) {
    await expect(merchant.getByText(/^Takes your Sparkle Radish \(sells for \d+\)$/)).toBeVisible();
    await merchant.getByRole("button", { name: /Deliver/ }).click();
    await expect(merchant.getByText("Delivered")).toBeVisible();
    await expect(shop.getByRole("listitem", { name: "Sparkle Radish", exact: true })).toHaveCount(0);
  }
});

test("SPK-3 the morning pat: after a live I'm up, one tap, once a day", async ({ page }) => {
  test.skip(
    localDate(new Date(Date.now() - 10 * 60_000), "Asia/Bangkok") !== localDate(new Date(), "Asia/Bangkok"),
    "today's wake would be yesterday's date",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  const email = uniqueEmail("sparkle-pat");
  await signIn(page, email);
  const id = await userIdFor(email);
  await setWakeMinutesAgo(id, 10); // the Wake block is current
  await page.goto("/today");
  await dismissNightOffer(page);
  await expect(page.getByRole("button", { name: "Pat Som good morning (once a day)" })).toHaveCount(0);
  await page.getByRole("button", { name: /I'm up/ }).click();
  const pat = page.getByRole("button", { name: "Pat Som good morning (once a day)" });
  await expect(pat).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Som may have a small gift for you.")).toBeVisible();
  await pat.click();
  // signIn's test roll (0.9999) is a coins day.
  await expect(page.getByRole("status").filter({ hasText: "Som found 5 coins for you." })).toBeVisible();
  await page.reload();
  await dismissNightOffer(page);
  await expect(page.getByRole("button", { name: /I'm up/ })).toHaveCount(0);
  await expect(pat).toHaveCount(0);
  // One wake result, not a copy per card (a shared React key once duplicated it).
  await expect(page.getByText(/on time!/)).toHaveCount(1);
});
