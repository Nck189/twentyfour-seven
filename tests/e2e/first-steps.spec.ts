import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, expectTouchTargets } from "../helpers/a11y";
import { setPrefs, signIn, uniqueEmail } from "../helpers/auth";
import { dismissNightOffer, leaveAfterSignIn } from "../helpers/day";
import { setWakeMinutesAgo, userIdFor } from "../helpers/db";
import { localDate } from "@/lib/time";
import { IS_PROD_RUN } from "../helpers/env";

/** The tutorial by doing (Minnie 2026-11-30): First steps with Som. */
test.skip(IS_PROD_RUN, "creates dedicated users");

test("FS-1 a new account: one step at a time; Show me lights the spot; doing it moves to the next step", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("steps"));
  await leaveAfterSignIn(page);
  await page.goto("/today");
  await dismissNightOffer(page);
  const card = page.getByRole("region", { name: /First steps with Som/ });
  await expect(card).toContainText("0 of 6");
  await expect(card.getByText("Plant your first seed")).toBeVisible();
  await expectTouchTargets(page);
  await expectNoHorizontalScroll(page);
  // Show me → the farm, with an empty plot lit up.
  await card.getByRole("link", { name: "Show me" }).click();
  const lit = page.locator('[data-coach="plant"].coach-ring');
  await expect(lit).toHaveCount(1);
  // Shown once: the hint leaves the address, so Back or a reload doesn't light it again.
  await expect(page).toHaveURL(/\/farm$/);
  // Another tap on Show me lights it again (G7 TUT R2 S4).
  await page.goto("/today");
  await dismissNightOffer(page);
  await card.getByRole("link", { name: "Show me" }).click();
  await expect(page.locator('[data-coach="plant"].coach-ring')).toHaveCount(1);
  await lit.click();
  await page.getByRole("dialog").getByRole("button", { name: "Radish" }).click();
  // Back on Today: the next step.
  await page.goto("/today");
  await dismissNightOffer(page);
  await expect(card).toContainText("1 of 6");
  await expect(card.getByText("Do the first 10 minutes of this block")).toBeVisible();
  // It folds to one line (no skipping), and stays folded on this device.
  await card.getByRole("button", { name: "Fold" }).click();
  await expect(card.getByText("Do the first 10 minutes of this block")).toHaveCount(0);
  await page.reload();
  await dismissNightOffer(page);
  await expect(card.getByRole("button", { name: "Open" })).toHaveAttribute("aria-expanded", "false");
});

test("FS-2 Thai", async ({ page }) => {
  await setPrefs(page, { locale: "th", theme: "light" });
  await signIn(page, uniqueEmail("steps-th"));
  await leaveAfterSignIn(page);
  await page.goto("/today");
  await dismissNightOffer(page);
  const card = page.getByRole("region", { name: /ก้าวแรกกับส้ม/ });
  await expect(card.getByText("ปลูกเมล็ดแรก")).toBeVisible();
  await expect(card.getByRole("link", { name: "พาไปเลย" })).toBeVisible();
});

test("FS-3 done on Today itself: the card moves on at once, no reload (G7 TUT S2-1)", async ({ page }) => {
  test.skip(
    localDate(new Date(Date.now() - 10 * 60_000), "Asia/Bangkok") !== localDate(new Date(), "Asia/Bangkok"),
    "a wake 10 min ago would land on yesterday",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  const email = uniqueEmail("steps-live");
  await signIn(page, email);
  await setWakeMinutesAgo(await userIdFor(email), 10);
  await page.goto("/today");
  await dismissNightOffer(page);
  const card = page.getByRole("region", { name: /First steps with Som/ });
  await expect(card).toContainText("0 of 6");
  await page.getByRole("button", { name: /I'm up/ }).click();
  await expect(card).toContainText("1 of 6");
});
