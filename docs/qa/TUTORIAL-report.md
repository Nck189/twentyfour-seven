# QC report: a tutorial you do, not one you skip

Minnie asked for this on 2026-11-30. Her complaint: "ตอนนี้มันดูน่ากดข้ามๆอย่างเดียวมากเลย". She asked for it to be built without a mockup, and for anything else confusing to be explained too. See DECISIONS: "A tutorial you do, not one you skip".

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | `npm run qc:static`: typecheck, lint, Prettier, i18n (EN = TH), art lint |
| G2 Functional | ✅ | **Unit:** step order and visibility, every step's link lights its target, the tips constraint mirrors `TIP_IDS`. **Integration:** `first_steps()` follows server facts only. It counts a late Night ritual, needs the on-time I'm up ticket, counts a planting after harvest, ignores backfilled first-10s, and can't be faked or read by someone else. **E2E (Chromium, local):** 182 passed, 1 skipped. New `first-steps.spec` checks one step at a time, the lit target, and the card moving on at once when a step is done on Today (this test failed before the fix), plus fold and Thai. `tips.spec` now finds "Skip all" in More |
| G3 Visual | ⏳ Mac baselines | Card on Today; the ring on the farm, checked by screenshot in light and dark |
| G4 UX | ✅ | One step at a time, in Som's words, each saying what it gives. "Show me" goes to the exact spot. It folds instead of skipping. Tips close themselves once done. Touch targets ≥ 44 px. The region name includes the progress |
| G5 Data & security | ✅ | `first_steps()` is read-only, security definer, `search_path=''`, and reads server-written facts only (the event types are on the server-only list). It pays no new rewards. Migration `20261202000000` widens the tips constraint (re-runnable) and needs Minnie's `db push` |
| G6 Production | ⏳ | After merge: `npm run qc:prod` |
| G7 Independent review | ✅ PASS (round 3) | **Round 1 FAIL**, 1 S2: the card didn't move on when a step was done on Today itself. Fixed test-first, along with 3 S3s (a late Night ritual not counting, the capsule tip placed twice, the weather tip in the side panel) and S4s. **Round 2 FAIL**, 1 S2: the "Show me" ring was hard to see on the farm field in dark mode. Fixed with a rust ring inside a white halo (screenshot checked), plus 2 S3s (quality copy, capsule tip closing) and S4s. **Round 3 PASS** (contrast measured on every background). Its 5 S4s are fixed too, with a test that a second Show me lights the ring again |

Accepted (S4):
- None of the four new tips (weather, quality, market, Seed-dex) has its own E2E. They use the same Tip component, which `tips.spec` covers.
- The card's fold is a per-device convenience (browser storage).
