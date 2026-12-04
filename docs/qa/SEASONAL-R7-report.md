# QC report: seasonal crops stay seasonal (STORY-R7)

Minnie picked my recommendation on 2026-11-30, option (a) as I described it to her. A seasonal seed plants only in its month. A seasonal plant regrows only until its month ends, and the harvest after that is its last. See DECISIONS: "Seasonal crops stay seasonal".

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | `npm run qc:static`: typecheck, lint, Prettier, i18n (EN = TH), art lint |
| G2 Functional | ✅ | **Unit:** `inSeasonOn` and `regrowsOn` on every month, including a plant from last year's season. **Integration:** the server refuses an out-of-season seed and keeps it, including on the replace path. A plant regrows in its month, and the harvest after it is the last. A plant left ripe into next year's month gives one last harvest, not a new season. Ordinary regrowing crops are unchanged. SQL matches TS (`_in_season`, `_regrows_on`) on a grid of months, crops and planting dates. Full vitest: 887/887. **E2E (Chromium, local):** CJ-SEASON-R7 (picker reason, a tap plants nothing and keeps the seed, the plot sheet's last-harvest line), plus the farm and seasonal specs (10/10) |
| G3 Visual | ⏳ Mac baselines | No baseline screen changes, except a seasonal seed in the picker out of its month |
| G4 UX | ✅ | The reason "Plants in November" stays readable. Only the art and name dim, and the tile is `aria-disabled` with the reason in its name. The plot sheet says "Regrows until the end of …" or "this harvest is its last". The shop says to plant within the month. A server refusal says the season ended |
| G5 Data & security | ✅ | The rule lives on the server (`plant_seed`, `harvest_plot`, security definer, `search_path=''`). The helpers are revoked from clients. Migration `20261203000000` needs Minnie's `db push` |
| G6 Production | ⏳ | After merge: `npm run qc:prod` |
| G7 Independent review | ✅ PASS (round 1) | No S1 or S2. Fixed: **SEAS-1** (S3), a plant left ripe into next year's month could regrow, now checked by season-year with a test; **SEAS-2** (S3), the Farm's day ignored an early "I'm up" at a month's edge, now uses the server's wake-day, and a refusal names the season; **SEAS-3** (S3), the reason was faint on a dimmed tile, now only the art dims. S4s fixed: SEAS-4 (one helper), SEAS-5 (punctuation in i18n), SEAS-6 (meaningless E2E assertion replaced; replace path and Snow Strawberry tested), SEAS-7 (docs), SEAS-8 (shop line) |

Accepted (S4): no E2E for the in-season "Regrows until …" line or Thai. Both strings are covered by the i18n check, and the logic by the unit and integration tests.
