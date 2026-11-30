import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, expectNoSeriousA11y } from "../helpers/a11y";
import { setPrefs, settle, signIn, uniqueEmail } from "../helpers/auth";
import { setWakeMinutesAgo, userIdFor } from "../helpers/db";
import { dismissNightOffer } from "../helpers/day";
import { IS_PROD_RUN } from "../helpers/env";
import { localDate } from "@/lib/time";

/** Review fix C3: the farm on Today (phones), from the farm load Today already makes. */
test.skip(IS_PROD_RUN, "creates dedicated users");

test("phones: Today shows the 7 plots in day order and opens the farm; the farm is read once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("strip"));
  const plotReads: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/rest/v1/plots")) plotReads.push(r.url());
  });
  await page.goto("/today");
  await dismissNightOffer(page);
  const strip = page.getByRole("link", { name: "Your farm: open it" });
  await expect(strip).toBeVisible({ timeout: 15_000 });
  const plots = strip.locator("[data-plot]");
  await expect(plots).toHaveCount(7);
  expect(await plots.evaluateAll((els) => els.map((e) => e.getAttribute("data-plot")))).toEqual([
    "wake",
    "focus",
    "work",
    "gradation",
    "free",
    "down",
    "sleep",
  ]);
  await settle(page);
  // The strip and the "one miss from dying" line share one read (no extra request on Today).
  expect(plotReads.length).toBeLessThanOrEqual(2); // the first read, plus at most its one quiet retry
  await expectNoSeriousA11y(page);
  await strip.click();
  await expect(page).toHaveURL(/\/farm$/);
});

test("iPad and Mac: no strip (the farm is in the side panel)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("strip-lg"));
  await page.goto("/today");
  await dismissNightOffer(page);
  await settle(page);
  await expect(page.getByRole("link", { name: "Your farm: open it" })).toBeHidden();
});

test("G7 R-C-8: a check-in on Today re-reads the farm once, so the strip follows it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setPrefs(page, { locale: "en", theme: "light" });
  const email = uniqueEmail("strip-follow");
  await signIn(page, email);
  // An "I'm up" to press. A press belongs to the calendar date, so within 10 minutes after
  // midnight "10 minutes ago" would be yesterday's wake (no button, CI 2026-11-27 00:05 +07):
  // then the wake is set 30 minutes ahead instead (a press is taken from 3 h before).
  const crossesMidnight =
    localDate(new Date(Date.now() - 10 * 60_000), "Asia/Bangkok") !== localDate(new Date(), "Asia/Bangkok");
  await setWakeMinutesAgo(await userIdFor(email), crossesMidnight ? -30 : 10);
  let plotReads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/rest/v1/plots")) plotReads++;
  });
  await page.goto("/today");
  await dismissNightOffer(page);
  await expect(page.getByRole("link", { name: "Your farm: open it" })).toBeVisible({ timeout: 15_000 });
  await settle(page);
  const before = plotReads;
  await page.getByRole("button", { name: /I'm up/ }).click();
  await expect.poll(() => plotReads, { timeout: 10_000 }).toBe(before + 1);
  await settle(page);
  expect(plotReads).toBe(before + 1);
});

test("G7 R-C-7 / N-3: every plot fits inside the strip on a small phone and on a wide portrait screen", async ({
  page,
}) => {
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("strip-fit"));
  for (const width of [360, 672]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/today");
    await dismissNightOffer(page);
    const strip = page.getByRole("link", { name: "Your farm: open it" });
    await expect(strip).toBeVisible({ timeout: 15_000 });
    const box = (await strip.boundingBox())!;
    for (const plot of await strip.locator("[data-plot]").all()) {
      const p = (await plot.boundingBox())!;
      expect(p.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(p.x + p.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(p.y).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(p.y + p.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
    }
  }
});

test("G7 F2 S3-4: Som in Today's header follows the block; the header fits 390 px in EN and TH", async ({
  page,
}) => {
  test.skip(
    localDate(new Date(Date.now() - 100 * 60_000), "Asia/Bangkok") !== localDate(new Date(), "Asia/Bangkok"),
    "today's wake would be yesterday's date",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  for (const locale of ["en", "th"] as const) {
    const email = uniqueEmail(`mark-${locale}`);
    await setPrefs(page, { locale, theme: "light" });
    await signIn(page, email);
    await setWakeMinutesAgo(await userIdFor(email), 100); // Focus: the day sky
    await page.goto("/today");
    await dismissNightOffer(page);
    await expect(page.locator("[data-mark]")).toHaveAttribute("data-mark", "meadow");
    await expectNoHorizontalScroll(page);
    await page.context().clearCookies();
  }
});

test("F4: until the farm arrives (just after Today's data), the strip is an empty field in the block's sky, not a blank card", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await setPrefs(page, { locale: "en", theme: "light" });
  await signIn(page, uniqueEmail("strip-wait"));
  // The farm is read just after Today's own data; hold that read back so the waiting field shows.
  await page.route(/\/rest\/v1\/plots/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fallback();
  });
  await page.goto("/today");
  const waiting = page.locator('[data-farm-strip="waiting"]');
  await expect(waiting).toBeVisible();
  const sky = await waiting.evaluate((el) => getComputedStyle(el.firstElementChild!).backgroundImage);
  expect(sky).toContain("linear-gradient");
  const before = await waiting.boundingBox();
  // Then the real strip takes its place, at the same size and spot (G7 F4 S4-2).
  const strip = page.getByRole("link", { name: "Your farm: open it" });
  await expect(strip).toBeVisible();
  await expect(waiting).toHaveCount(0);
  const after = await strip.boundingBox();
  expect(after).toEqual(before);
});
