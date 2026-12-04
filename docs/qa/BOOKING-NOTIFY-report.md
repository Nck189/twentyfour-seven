# QC report: telling the owner about time requests (R-M12-11)

Deferred since M12, built in the deferred-ideas batch (Minnie, 2026-11-30: "ไอเดียที่เลื่อนไว้ทำเลยตามที่คิดว่าดี"). See DECISIONS: "Telling the owner about time requests". Rebuilt on 2026-12-04 after the build machine was replaced (the first build was never pushed); the rebuild includes every G7 fix below.

| Gate | Result | Evidence |
|---|---|---|
| G1 Static | ✅ | `npm run qc:static`: typecheck, lint, Prettier, i18n (EN = TH), art lint |
| G2 Functional | ✅ | **Unit:** the notification's words in EN and TH, in the owner's timezone, held until quiet hours end (across midnight too), long names cut within the server's limits, and the tap URL. **Integration:** one notification per pending request of someone with a device, queued only by the server; re-planning a day keeps it; answering it, or turning the switch off, stops it; with two requests on one day, answering one stops only its own; requests don't use up the day's reminder cap; the fire time is clamped to 24 h. **E2E:** CJ-SHARE-1 checks the count on the More tab and the Sharing row, that the notification's link brings the inbox into view, and that the count goes away after an answer |
| G3 Visual | ⏳ Mac baselines | The More tab shows a badge only when a request waits (not in the baselines) |
| G4 UX | ✅ | The badge is fruit red with white text (5.9:1 light, 6.1:1 dark). The tab's name says "More, 1 time request waiting". The Sharing row says it too. The app icon shows the count where supported. Touch targets unchanged |
| G5 Data & security | ✅ | `notify_booking` is service role only. Visitors reach it only through `request_slot`'s limits (5 an hour, 20 a day), and names are already cleaned there. Push text is plain. Migration `20261204000000` needs Minnie's `db push`, then `push-send` is redeployed |
| G6 Production | ⏳ | After merge: `npm run qc:prod`, and a real request to check the notification on the phone |
| G7 Independent review | ✅ PASS (round 1) | No S1 or S2. Fixed: **BOOK-1** (S3) a notification could still go out for an answered request when another waited on the same day (now checked per request, with a test); **BOOK-2** (S3) requests counted toward the owner's daily reminder cap (now left out; none is queued with the switch off); **BOOK-3** (S3) the notification's link didn't bring the inbox into view (now scrolls once it loads, asserted in E2E). S4s fixed: BOOK-4 (event logged on the fallback save), BOOK-5 (the fallback never looks saved when it isn't), BOOK-6 (the badge refreshes on route changes) |

Accepted (S4): the badge counts requests that wait and haven't ended; the inbox header counts every pending one, including those whose time has passed (they can only be declined).
