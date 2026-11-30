# QC report: Block Clock notifications, the Now bar, iPhone sound

Minnie asked for this on 2026-11-30. She wants notifications to be a highlight of the app: how long is left in this session, and what's next. She picked both recommended defaults (Balanced mode, and "10 min left" on blocks of an hour or more). She also reported sounds sometimes being silent on her iPhone. See DECISIONS: "Block Clock notifications" and "iPhone sounds…". Design page: https://claude.ai/artifact/PwSAN2jFoNxNELNiQkLrWo

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | `npm run qc:static`: typecheck, lint, Prettier, i18n (EN = TH), art lint |
| G2 Functional | ✅ | **Unit:** the planner (modes, ending, halfway, merged transitions, the near rule, words in EN and TH), the sender's tags, the Now bar, sound resume (suspended, interrupted, slow, failed, no tap), and the public cron paths. **Integration:** per-day replacement (a wake-only old upload keeps tomorrow's plan), the send-time checks (mode, finished, set aside, Vacation), service-role-only functions, the server's nightly plan for a real account (EN/TH, mode, untracked). **E2E (Chromium, local):** 178 passed, 2 skipped; new `now-bar.spec` (EN/TH, live countdown, rests at night, steps aside on Today) |
| G3 Visual | ⏳ Mac baselines | Now bar on Plan/Farm/More; the Notifications card's mode picker |
| G4 UX | ✅ | Every notification says now / until when / next. Calm, Balanced and Full modes. Nothing for blocks already done, set aside or untracked. Now bar: 56 px target, a live label for screen readers, hidden on Today and during Sleep |
| G5 Data & security | ✅ | Planning for someone else and listing users are service-role only. The cron route fails closed without `CRON_SECRET` and returns counts only. Each upload is capped at 24; the daily cap still holds. Migration `20261201000000` needs Minnie's `db push`. The app falls back if it ships first |
| G6 Production | ⏳ | After merge: redeploy `push-send`, check `CRON_SECRET`, and check `/api/push-plan` in Vercel logs after 21:00 (docs/M11-push-setup.md steps 7–8), then `npm run qc:prod` |
| G7 Independent review | ✅ PASS (round 2) | **Round 1 FAIL** (2 S2s): the proxy redirected the cron to /login, so the nightly planner never ran; and on Android a replacing notification was silent (no `renotify`). Both are fixed test-first, along with 4 S3s: an old app wiping tomorrow's plan, the deploy order, Plan edits re-planning, and the Now bar overlapping Plan's prompt. **Round 2 PASS:** its S3 (only today's planner falls back before the migration) and both S4s (an empty tag; the fallback settings not looking saved) are fixed |

Accepted (S4):
- The transition title "Focus done → Work" still names Focus when Focus was set aside.
- Today's two planners each read the push settings once.
- The cron compares `CRON_SECRET` like keepalive, not in constant time.

Limits (told Minnie): a live countdown on the lock screen or Dynamic Island needs a native iOS app. iPhone web notifications can't carry buttons.
