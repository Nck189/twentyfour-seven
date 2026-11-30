# QC report: Sparkle crops

Minnie asked for this on 2026-11-27: every crop, the monthly ones too, has a low chance to come out "perfect and sparkly". The chance rises with real effort, and the game explains it briefly. Her words: "ที่เหลือโอเคเอาตามที่เหมาะสม". See DECISIONS ("Sparkle crops", "No freshness bonus").

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | tsc, eslint, Prettier, i18n (EN = TH, ICU plurals valid) |
| G2 Functional | ✅ | **Vitest 850/850.** Unit: chance parts, cap, pity, plot input, the one hint, factory ignores sparkles. Integration: rolls, first-of-kind coins once, pity, 3× price, merchant on and off days, orders refuse sparkles, pat (coins / dust / dust already waiting), server-only events, client writes refused. Harvest parity now also checks that the chance the plot sheet shows equals the chance the server rolled against, over 40 random weeks. **Local E2E, Chromium:** 177 passed, 2 skipped. New `sparkle.spec` covers the chance line and its breakdown, a sparkle harvest with motion off, the shelf and the merchant, and the morning pat |
| G3 Visual | ⏳ Mac baselines | Plot sheet line, sparkle pop, shelf row, merchant card, pat card (screenshots checked at 390 px) |
| G4 UX | ✅ | One line by default; "Why?" opens one short line per part and one hint. Touch targets ≥ 44 px. The sparkle pop still shows with motion off and is announced to screen readers |
| G5 Data & security | ✅ | Rolls only inside `harvest_plot` (security definer, `search_path=''`, `auth.uid()`, row locks). New tables are select-only with forced RLS. The test hook is service-role only. The merchant can't be paid twice (primary key), the pat can't be given twice (locked re-read), first-of-kind coins are paid once. Migration `20261128020000` is idempotent and needs Minnie's `db push` |
| G6 Production | ⏳ | After merge: `npm run qc:prod` |
| G7 Independent review | ✅ PASS | No S1/S2. Fixed test-first: 4 S3s and 5 S4s (see below) |

**Fixed from the review**
- S3-1: the two new event types were writable by clients. Six older server-only types were missing from the policy too (tracked blocks, farm yard, invites); all eight are protected now.
- S3-2: a dust pat while dust was already waiting gave nothing. Dust doesn't stack, so that pat gives 5 coins instead.
- S3-3: the hint suggested things that could no longer change a ripe crop, and first-10 for untracked plots.
- S3-4: the merchant test ran its main path only on merchant days. It now runs both paths every time, and orders are shown to refuse sparkles.
- S4: `_sparkle_order_day` overflow; `pat_on >= today`; a sparkle-only first harvest now reveals the farm's next features; the merchant row says which sparkle it takes and what it would sell for; screen-reader text for the pop.

**Accepted (S4)**
- The sparkle dex shows "×n" built in code. It is aria-hidden, and the label carries the count.
- The `harvests` backfill touches `updated_at` on every `game_state` row once.

**Deferred:** sparkles shown in the yard; factory sparkle products.
