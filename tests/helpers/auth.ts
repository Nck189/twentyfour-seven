import type { Page } from "@playwright/test";
import { STORY_BEATS, isSeasonalBeat } from "@/content/story";
import { IS_PROD_RUN, PROD_SMOKE_EMAIL, SB_SERVICE_KEY, SB_URL } from "./env";

export function uniqueEmail(tag = "e2e") {
  return `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
}

/**
 * Signs a (new) user in through the real /auth/callback route using an admin-generated link.
 * First-run setup is marked done unless `onboarded: false` (only the onboarding tests need it):
 * its card changes Today (e.g. the Night ritual isn't offered by itself while it shows).
 */
export async function signIn(
  page: Page,
  email = IS_PROD_RUN ? PROD_SMOKE_EMAIL : uniqueEmail(),
  {
    onboarded = true,
    tips = false,
    story = false,
    newAccount = false,
  }: {
    onboarded?: boolean;
    tips?: boolean;
    story?: boolean;
    /**
     * Keep the account brand-new. By default it is made about a day old, so Today shows its
     * everyday screen: a new account's first day keeps to one thing to do (review fix C1).
     */
    newAccount?: boolean;
  } = {},
) {
  const res = await fetch(`${SB_URL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: SB_SERVICE_KEY,
      Authorization: `Bearer ${SB_SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "magiclink", email }),
  });
  if (!res.ok) throw new Error(`generate_link failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { id: string; hashed_token: string; verification_type: string };
  if (onboarded && body.id) {
    // Merge: the same jsonb remembers other first-run facts (locale_set: a 2nd device must not
    // push its own language over the account's, CJ-14).
    const headers = {
      apikey: SB_SERVICE_KEY,
      Authorization: `Bearer ${SB_SERVICE_KEY}`,
      "Content-Type": "application/json",
    };
    const url = `${SB_URL}/rest/v1/profiles?user_id=eq.${body.id}`;
    const [prof] = (await (await fetch(`${url}&select=onboarding`, { headers })).json()) as {
      onboarding: Record<string, unknown> | null;
    }[];
    if (!prof?.onboarding?.done) {
      await fetch(url, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ onboarding: { ...prof?.onboarding, done: true } }),
      });
    }
  }
  if (!newAccount && !IS_PROD_RUN && body.id) {
    await fetch(`${SB_URL}/rest/v1/profiles?user_id=eq.${body.id}`, {
      method: "PATCH",
      headers: {
        apikey: SB_SERVICE_KEY,
        Authorization: `Bearer ${SB_SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ created_at: new Date(Date.now() - 26 * 3_600_000).toISOString() }),
    });
  }
  // Harvests never sparkle (random) unless a test is about them: they'd change what a harvest shows.
  if (!IS_PROD_RUN && body.id) {
    await fetch(`${SB_URL}/rest/v1/sparkle_test_rolls`, {
      method: "POST",
      headers: {
        apikey: SB_SERVICE_KEY,
        Authorization: `Bearer ${SB_SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify({ user_id: body.id, roll: 0.9999 }),
    });
  }
  // First-time tips are off unless a test is about them (they'd add bubbles to every screen).
  if (!tips && !IS_PROD_RUN && body.id) {
    await fetch(`${SB_URL}/rest/v1/profiles?user_id=eq.${body.id}`, {
      method: "PATCH",
      headers: {
        apikey: SB_SERVICE_KEY,
        Authorization: `Bearer ${SB_SERVICE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tips_off: true }),
    });
  }
  // Story beats with Som are marked seen unless a test is about them (a cutscene would cover the
  // Farm). Also on prod: the shared smoke account opens the Farm.
  if (!story && body.id) {
    await fetch(`${SB_URL}/rest/v1/story_seen`, {
      method: "POST",
      headers: {
        apikey: SB_SERVICE_KEY,
        Authorization: `Bearer ${SB_SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=ignore-duplicates",
      },
      // Seasonal beats are recorded once a year as `<beat>:<year>`: cover last, this and next year.
      body: JSON.stringify(
        STORY_BEATS.flatMap((b) => {
          const y = new Date().getUTCFullYear();
          return isSeasonalBeat(b) ? [y - 1, y, y + 1].map((n) => `${b}:${n}`) : [b];
        }).map((beat) => ({ user_id: body.id, beat, day: "2000-01-01" })),
      ),
    });
  }
  if (IS_PROD_RUN) {
    // The shared smoke account must start each test in English (the app applies the account's language).
    const user = (await (
      await fetch(`${SB_URL}/auth/v1/admin/users?email=${encodeURIComponent(email)}`, {
        headers: { apikey: SB_SERVICE_KEY, Authorization: `Bearer ${SB_SERVICE_KEY}` },
      })
    ).json()) as { users?: { id: string; email: string }[] };
    const id = user.users?.find((u) => u.email === email)?.id;
    if (id) {
      await fetch(`${SB_URL}/rest/v1/profiles?user_id=eq.${id}`, {
        method: "PATCH",
        headers: {
          apikey: SB_SERVICE_KEY,
          Authorization: `Bearer ${SB_SERVICE_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ locale: "en" }),
      });
    }
  }
  await page.goto(`/auth/callback?token_hash=${body.hashed_token}&type=${body.verification_type}`);
  await page.waitForURL("**/today");
  await settle(page);
  return email;
}

/**
 * Waits until the page's own requests have finished (or 10 s). Tests navigate with `page.goto`,
 * a hard navigation; on the CI runner WebKit fails one that starts while Today is still loading
 * ("WebKit encountered an internal error"). Every such failure in two CI runs left Today right
 * after landing on it, and no spec that waited first ever hit it. Real use isn't affected: the
 * app's own tabs navigate on the client.
 */
export async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
}

/**
 * Today reads the farm 2 s after its own data (on purpose, for speed), which starts after the
 * network has gone idle once. A test that leaves Today right after landing on it waits for that
 * read too (CI #35: CJ-14 on Mac WebKit hit "internal error" mid-read). Only where needed: in
 * `settle()` it cost every test ~2 s and pushed CI past its 45-minute limit (#36).
 */
export async function settleToday(page: Page) {
  await settle(page);
  const waiting = page.locator('[data-farm-strip="waiting"]');
  if ((await waiting.count()) > 0) {
    await waiting.waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
    await settle(page);
  }
}

export async function setPrefs(
  page: Page,
  prefs: { locale?: "en" | "th"; theme?: "light" | "dark" | "system"; animations?: boolean },
) {
  // Seed once per tab; later reloads keep whatever the app (or the test) saved.
  await page.addInitScript((p) => {
    if (sessionStorage.getItem("247-prefs-seeded")) return;
    sessionStorage.setItem("247-prefs-seeded", "1");
    localStorage.setItem(
      "247-prefs",
      JSON.stringify({
        state: {
          locale: p.locale ?? "en",
          theme: p.theme ?? "light",
          soundOn: true,
          // Animations are skipped in specs unless one checks them (review fix F2).
          skipAnimations: !p.animations,
        },
        version: 0,
      }),
    );
  }, prefs);
}
