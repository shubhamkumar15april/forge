# Payments, alerts, roles and analytics

Phase 2, built in December 2026. Code: `client/src/server/features/online-payments.ts`, `notifications.ts`, `staff-roles.ts`, `analytics.ts` and `client/src/server/platform/razorpay.ts`, `web-push.ts`.

## Go live, in this order

1. Apply the four migrations `20261228000100` to `20261228000400` to Supabase. They only add things, so the version that is already live keeps working.
2. Deploy the Worker (`npm run cf:deploy`).
3. Finish KYC at Razorpay. Ask their support to switch on **Subscriptions** with **UPI Autopay** if you want autopay.
4. In Forge open **Settings > Integrations > Online payments with Razorpay** as Super admin. Each branch has its own keys (they can be the same account).
   - **Keys**: Razorpay > Account & Settings > API Keys. Start with test keys (`rzp_test_`). Forge asks Razorpay whether the pair works before it saves.
   - **Webhook**: Razorpay > Account & Settings > Webhooks > Add. Paste the address and the secret that Forge shows, and tick the events listed there. Test mode and live mode each need their own webhook in Razorpay.
   - Tick **Accept online payments**, then what students may do in the app.
5. Make a payment link on an unpaid invoice, pay it with a test method, and see the invoice turn to paid. Then change to live keys and add the live webhook.
6. On your own phone open **Notifications** in Forge and tap **Turn on alerts**. On an iPhone add Forge to the Home Screen first; Apple only allows alerts there.

## How money is recorded

| Way | Who starts it | What is stored |
| --- | --- | --- |
| At the desk | Staff, on an invoice or student | Amount, **method and who took it (both required)**, optional reference and note |
| Payment link | Staff ("Make link") or the student ("Pay now") | Amount, how it was paid, Razorpay's fee. One open link per invoice |
| Autopay | Staff or the student sets it up, the student approves it in their UPI app or bank | Each charge is a payment. It pays the open fee, or renews the enrolment when that is due |
| Course | The student buys a course on the website or iPhone app | Its own Razorpay page. The invoice is made when the money arrives, so an unfinished purchase leaves no debt. See [courses](STUDENT_APP.md#courses) |

Every payment, by any way, goes through one function (`recordPayment`) in one transaction. It settles the invoice, **lifts an unpaid-fee door block** by working the student's access out again, and writes the notifications. A block that staff set by hand stays until staff remove it.

- A webhook is only trusted with a valid signature. Each event is stored once, so a repeat changes nothing.
- Razorpay sends a webhook again for 24 hours when it gets no answer. **Check payment** (and closing or replacing a link) asks Razorpay directly.
- When an invoice is paid at the desk, voided or changed, its open link is cancelled, so nobody pays twice. If a student pays at that very moment, the money is kept as credit and staff are told.
- A refund in Forge is a record. Send the money back in the Razorpay dashboard (or in cash) yourself.
- A student who still has autopay or an open link cannot be erased until it is stopped.

## Notifications

- **Student**: "Payment received" at once, in the app's bell and as an alert on phones that turned alerts on (iPhone and browser version). The Android app shows it in the bell; pop-up alerts there need a Firebase project, which is not set up.
- **Admins** (Super admin, Branch admin, and custom roles that may see reports): every payment, refund and autopay problem in the bell and as an alert.
- **Nightly summary**, 9:30 pm by default, per branch: total collected, every payment with method, who took it and the note, cash in hand per person, expenses, stock bought, Razorpay fees, refunds, what is left, the month so far, overdue fees, check-ins and new students. Money that arrives later is in the next night's summary.
- Super admins change the switches and the time on the Notifications page.

Alerts use the browsers' own free push services. The text is encrypted for the one device. Nothing polls: the bell count comes with the startup request, and an alert that arrives while Forge is open adds to it.

## Staff roles

Super admins make roles under **Staff Roles** from a list of permissions (`client/src/lib/access/permissions.ts`) and give them to staff per branch. The server checks every request against the permission its route needs (`client/src/server/domain/route-permissions.ts`); a test fails if a route has none. Some actions always stay with Super admins, such as changing roles, keys and branches.

## Analytics

**Analytics > Trends** reads small daily totals (`analytics_daily`, `analytics_batch_daily`, `analytics_hourly`). The database refreshes the last days every half hour and the last weeks each night with `pg_cron`, so opening the page costs one small query. A fee counts for the batch the student is in; when a student has several batches it is split evenly.

## Tests

`client/src/__tests__/server/payments.db.test.ts` runs the whole money path (`courses.db.test.ts` does the same for courses and coupons) against a real, freshly migrated Postgres. It is skipped unless `FORGE_TEST_DATABASE_URL` is set.
