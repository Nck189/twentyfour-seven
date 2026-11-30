import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, expectTouchTargets } from "../helpers/a11y";
import { setPrefs, signIn, uniqueEmail } from "../helpers/auth";
import { leaveAfterSignIn, setBlockNow } from "../helpers/day";
import { IS_PROD_RUN } from "../helpers/env";

/** Block Clock (Minnie OK 2026-11-30): the Now bar shows what's on, the time left and what's next. */
test.skip(IS_PROD_RUN, "creates dedicated users");

test("NOW-1 the Now bar on Farm and More: the block, a live countdown; tap opens Today, where it steps aside", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("nowbar"));
  await leaveAfterSignIn(page);
  await page.goto("/farm");
  // A Focus block from 10 min ago to 50 min from now, saved on this device (as Today does).
  await setBlockNow(page, "focus");
  await page.reload();
  const bar = page.getByRole("link", { name: /^Now: Focus until \d\d:\d\d, (4\d|50):\d\d left\./ });
  await expect(bar).toBeVisible();
  const first = await bar.getAttribute("aria-label");
  await page.waitForTimeout(1500);
  expect(await bar.getAttribute("aria-label")).not.toBe(first); // it counts down live
  await expectTouchTargets(page);
  await expectNoHorizontalScroll(page);
  await page.goto("/more");
  await expect(page.getByRole("link", { name: /^Now: Focus/ })).toBeVisible();
  await page.getByRole("link", { name: /^Now: Focus/ }).click();
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByRole("link", { name: /^Now: / })).toHaveCount(0);
});

test("NOW-2 Thai, and nothing at night", async ({ page }) => {
  await setPrefs(page, { locale: "th", theme: "light" });
  await signIn(page, uniqueEmail("nowbar-th"));
  await leaveAfterSignIn(page);
  await page.goto("/farm");
  await setBlockNow(page, "focus");
  await page.reload();
  await expect(page.getByRole("link", { name: /^ตอนนี้: โฟกัส ถึง \d\d:\d\d เหลือ/ })).toBeVisible();
  // A saved Sleep block: the bar rests.
  await page.evaluate(() => {
    const now = Date.now();
    const blocks = [
      {
        key: "sleep",
        start: new Date(now - 600_000).toISOString(),
        end: new Date(now + 3_000_000).toISOString(),
      },
    ];
    localStorage.setItem("247-block-clock", JSON.stringify({ state: { blocks }, version: 0 }));
  });
  await page.reload();
  await expect(page.getByRole("link", { name: /^ตอนนี้:/ })).toHaveCount(0);
});
