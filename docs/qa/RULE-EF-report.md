# QC report: E + F — gentler wording; pilot health on the admin page

Minnie OK'd this on 2026-11-27 as part of the flexibility batch. See DECISIONS ("E: tone", "F: pilot health").

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | `npm run qc:static`: typecheck, lint, Prettier, i18n (EN = TH), art lint |
| G2 Functional | ✅ | Unit 515/515. Funnel maths: shares, tracked-day denominators, the people threshold (1 person × 14 days shows nothing), and per-block people. E2E: admin page shows Pilot health; the weekly review takes the pulse |
| G3 Visual | ⏳ Mac baselines | Timeline "Not done" colour, Stats titles, weekly review pulse |
| G4 UX | ✅ | Red only for real errors. Table has a caption and headers; regions are named; pulse buttons are 44 px |
| G5 Data & privacy | ✅ | Admin-only (`isAdminEmail`, service role on the server). Only aggregates reach the page. Below 5 people nothing is shown (shares, day counts, tool users, untracked count). The pulse needs 5 answers. Answers are whitelisted, and only the latest per person counts |
| G6 Production | ⏳ | After merge: `npm run qc:prod`; look at `/admin/retention` once the pilot has 5+ people |
| G7 Independent review | ✅ PASS on re-review | Round 1 FAIL, 1 S2 (privacy): suppression counted person-days, so one friend's exact rates showed. Fixed with a 5-person threshold everywhere. S3s fixed: "active" now uses the farm's rule; no Wake/Down rows; finished days only; stable paging; an error line instead of a missing section; copy. Re-review S3: day counts are hidden too below the threshold. Fixed |

Accepted: tool use is client-logged (events), so it counts people who used a tool, not taps; one person can't inflate it beyond 1.
