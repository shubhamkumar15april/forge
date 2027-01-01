# Door access rules (Phase 1)

Forge decides, for every student, whether the biometric door should let them in right now. Staff see and change this on **Entry & Access** (`/access`).

## The rules, in order

1. **Student not active** (archived or erased): always blocked. Nothing overrides this.
2. **Staff override**: "allow" or "block", with a reason, until a time or until removed. The newest live override wins. Reception can set overrides of up to 24 hours; managers and owners have no limit. Every override is audit-logged.
3. **No active fee plan** (none, frozen, not started, ended): blocked.
4. **Fees overdue** (when the rules are on): blocked once the oldest unpaid invoice is more than *N* days past its due date (branch setting, 0–90 days, default 7). Recording a payment at the desk or receiving a payment webhook re-checks the student straight away.
   A plan's fee (enrolment or renewal) is due on the day the plan starts, or the day it is invoiced if the start is backdated, so *N* is the only grace period. Until 15 Dec 2026 plan fees were due 7 days after invoicing, which gave unpaid students about a week more than the setting said; migration `20261215000100_plan_fee_due_on_start.sql` moves existing unpaid plan fees to the new rule. An allowed student with an unpaid fee shows "Fee due on … is unpaid; blocks from …" on Entry & Access.
5. **Class time** (when the rules are on): allowed only inside the student's own times if set, otherwise their batches' days and times, opened *early* minutes before and kept open *late* minutes after (default 15 each). A student with no batch and no own times has no time limit.

The engine is one pure function, `evaluateAccess` in `client/src/server/domain/access-rules.ts`, tested in `client/src/__tests__/server/access-rules.test.ts`.

## How it stays cheap

- `member_access_state` stores one row per student: the decision, the reason and `next_check_at`, the moment the answer could next change (window start/end, fee deadline, plan end, override end, at most 24 hours ahead).
- Database triggers on invoices, memberships, batch membership, batches and members set `next_check_at = now()`, so any change is picked up without the app having to remember.
- A Cloudflare **Cron Trigger every 2 minutes** (`client/wrangler.jsonc`, `client/worker/entry.mjs`) calls `POST /api/v1/webhooks/access-scheduler` inside the same Worker. One indexed query finds due students (40 per run); usually it finds none. The route is authenticated with an HMAC of `FORGE_APP_SECRET`, so there is no new secret to set.
- At most 30 device calls per run, so a run stays inside the Workers Free limits. Anything left over is picked up 2 minutes later.
- Screens read `member_access_state` and pre-aggregated counts, not invoices or attendance history.

## What the device gets

Each enrolled device user gets the window the engine wants, and Forge only calls TimeWatch when that window differs from what was last sent. Branch setting **How the biometric device blocks a student**:

| Mode | Allowed | Blocked | Notes |
| --- | --- | --- | --- |
| `delete` (default) | `AddUser` with valid-from/to | `DeleteUser` | How Forge worked before Phase 1. |
| `validity` | `AddUser` with valid-from/to | `AddUser` with a validity that ended a minute ago | Keeps fingerprints and faces on the device. Use once TimeWatch confirms the device honours `AccesstimeFrom`/`AccesstimeTo`. |
| `punch_only` | Device follows plan and fee rules only | | Class-time violations are flagged when punches are read (Attendance review queue). |

Outside class time, Forge programs the device with the **next** class window ahead of time, so the door opens on time even if the internet is down.

Punches read from the device are checked against the rules **at the punch time**; a punch outside the rules goes to the review queue with the reason.

## After merging

1. Apply `supabase/migrations/20261213000400_access_rules.sql` (Supabase SQL editor or `supabase db push`).
2. `npm run cf:build && npm run cf:deploy` in `client/`. Wrangler registers the cron trigger.
3. Open **Entry & Access → Rules**, switch the rules on and save. Every student is re-checked within a few minutes.

## Open question for TimeWatch

Does the iDMS `AddUser` call update an existing user's `AccesstimeFrom`/`AccesstimeTo`, and does the device refuse a punch outside that window? If yes, switch the branch to `validity` mode.
