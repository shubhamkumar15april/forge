# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Cursor and others) working on Forge. Read this file, then `docs/ROADMAP.md`, before changing code.

## What this is

Forge started as a gym management app and is being turned into a platform for a multi-branch **dance academy**: admin portal, member app (Android APK + iOS PWA), biometrics, payments, courses, chat, live classes and messaging. `docs/ROADMAP.md` lists the phases and why they are in that order. Build phases in that order unless the owner says otherwise.

Use dance wording in anything a user sees: students (members), instructors (trainers), batches, styles, levels, recitals. Do not rename database tables or API paths just for wording; change labels in the UI.

Words to use in anything a user reads (pages, toasts, API error messages, demo data):

| Code / database name | Say instead |
| --- | --- |
| member | student |
| membership | enrolment |
| membership plan | fee plan |
| trainer, coach | instructor |
| workout plan | practice plan |
| assessment | skill review |
| gym | academy (or studio for the room) |
| owner / manager / reception role | Super admin / Branch admin / Front desk (use `roleLabel()` from `client/src/lib/wording.ts`) |

Spell enrol, enrolment, enrolled the British/Indian way. Leave codes, URLs, role keys, enum values, SQL and CSV column names as they are.

## Stack

- **Web app**: Next.js 16 App Router, React 19, TypeScript (strict), Tailwind CSS v4, in `client/`. This Next.js version has breaking changes from what you may know; read `client/AGENTS.md` and the docs in `client/node_modules/next/dist/docs/` before writing Next.js code.
- **API**: `/api/v1` is a backend-for-frontend inside the Next.js app (`client/src/server`). Routes are registered per feature, validated, role-checked and described in `docs/openapi.json`.
- **Database**: Supabase Postgres, schema `forge`. The Worker connects through Cloudflare Hyperdrive (query cache disabled) as the restricted `forge_runtime` role using `pg`.
- **Auth**: Supabase Auth verifies credentials; Forge sessions, roles and branch assignments decide access.
- **Hosting**: Cloudflare Workers via OpenNext (`client/wrangler.jsonc`, `npm run cf:build`).
- **Planned additions** (see roadmap): Cloudflare R2 (files), Durable Objects (chat, live-class signalling), Cloudflare Realtime SFU/TURN (live video), Workers AI / DeepSeek (assistant, transcription), Capacitor (Android shell for the member app), Razorpay or Cashfree (payments), Meta WhatsApp Cloud API, a DLT SMS provider, ElevenLabs (voice).

## Layout

| Path | What |
| --- | --- |
| `client/src/app` | Pages by route group: `(auth)`, `(operations)`, `(revenue)`, `(training)`, `(admin)`, `(portal)`, `(system)`, plus `api/` |
| `client/src/server/api` | Router, dispatcher, input validation, pagination, problem responses |
| `client/src/server/features` | One file per domain; each owns its SQL, validation, transactions and audit events |
| `client/src/server/platform` | Postgres, Supabase Auth, crypto, outbound-request safety, biometric iDMS client |
| `client/src/server/services` | Audit log, idempotency |
| `client/src/demo` | Browser-only demo mode data and store |
| `client/student-app` | Student app (Vite): `/app/` PWA and Android web files. Shared types and validation in `client/src/lib/student-app`. See `docs/STUDENT_APP.md` |
| `client/android` | Capacitor Android project |
| `client/src/lib/media` | On-device photo and video compression (HD switch). Use it for every photo or video upload |
| `client/src/lib/courses` | Course lessons: convert and encrypt before upload, decrypt and play, prices. Never store or log a readable piece or a key. See `docs/STUDENT_APP.md#courses` |
| `client/src/lib/meetings`, `client/worker/meeting-room.mjs` | Live classes on Cloudflare Realtime: room, engine and local recording. Never upload a recording, and never send the Realtime secret or a session id to an app. See `docs/LIVE_CLASSES.md` |
| `docs/PAYMENTS.md` | Razorpay, notifications, staff roles and analytics: how they work and how to go live. All money goes through `recordPayment` in `billing.ts` |
| `supabase/migrations` | SQL migrations, named `YYYYMMDDHHMMSS_description.sql` |
| `docs/` | Architecture, deployment, runbook, roadmap. `STATUS.md` and `ACCEPTANCE.md` partly describe an older .NET backend; trust the code and `ARCHITECTURE.md` first |

## Conventions

- Every business row is **branch-scoped** (`branch_id`). Always filter by the caller's active branch. Cross-branch access is for the owner role only and must be explicit.
- Multi-step writes run in one transaction on one connection, with optimistic `version` checks, an idempotency key where the client can retry, and an audit event.
- New HTTP operations: add to the feature's route definitions, update `docs/openapi.json`, run `npm --prefix client run gen:api`. The contract test fails if they drift.
- Secrets for providers are stored encrypted (`provider-crypto.ts`) and only ever shown masked. Never log request bodies, tokens or keys.
- A new route needs a permission in `client/src/server/domain/route-permissions.ts`; in the UI ask `can(user, key)` or `canOpenPage(user, href)`, never the role name.
- Outbound calls to configurable URLs go through `outbound-security.ts`.
- Schema changes go in a new migration; never edit an applied one.
- Keep demo mode working when you add a screen (add fixtures in `client/src/demo`).
- Animations use Lottie (`.lottie` files) and must respect "reduce motion".

## Cost rules (important)

The project runs on Supabase Free and Cloudflare Free. Design every feature to stay inside them.

1. **Minimise Supabase reads and egress.** No polling. No `SELECT *` on wide tables. Paginate with the existing keyset helpers. Dashboards read pre-aggregated summary tables, not raw history. Keep the request budget in `docs/ARCHITECTURE.md`: shell data comes from `/bootstrap`, screens read date and currency from the session instead of `/overview`, reads go through `apiFetch` (in-memory cache), and handlers use `branch(context)` rather than re-querying the branch.
2. **Offline cache first in the member app.** Paint from IndexedDB/SQLite, then sync only when online and stale, through a delta endpoint (`?since=` cursor) with ETags. One app open should cost about one small request.
3. **Keep the admin portal's no-cache policy.** The service worker must never cache `/api/*` or authenticated pages on shared desk PCs. Offline data is a member-app feature only.
4. **Files never go into Postgres or Supabase Storage.** Upload browser → R2 with presigned URLs. Store only keys/links in the database. Compress images in the browser before upload.
5. **No heavy work in a Worker.** Workers Free has 10 ms CPU per request. No FFmpeg, no image re-encoding, no large loops. Images and videos are compressed on the sender's device before upload (Android MediaCodec/Media3, WebCodecs in browsers, ffmpeg.wasm only as a fallback). There is no server-side transcoding.
6. **Live-class recordings stay on the recording device.** Never upload a recording to R2, Supabase or any online storage unless an admin explicitly chooses to publish it as a course module.
7. **Chat and live-class signalling live in Durable Objects**, not Supabase Realtime (200-connection cap).
8. **Paid APIs** (LLM, TTS, WhatsApp, SMS, transcription) must have a per-branch on/off switch, per-user or per-day caps, and usage logging. Cache and reuse generated output (e.g. pre-rendered voice reminders).
9. If a feature cannot fit the free tiers, stop and say so with the cost, instead of quietly adding a paid dependency.

## Checks before you finish

```sh
npm ci --prefix client
npm run lint
npm run typecheck
npm run test
npm run build          # or npm run cf:build for the Worker bundle
```

Run the Playwright suites (`npm run test:e2e`) when you change a screen. Add or update Vitest tests next to the existing suites in `client/src/__tests__`.

## Phase order

0. Foundation: dance wording, styles/levels/batches, guardians, scheduled backups, monitoring, Lottie
1. Biometric access windows, fee-overdue block, manual overrides; multi-branch super admin
2. Payment gateway and autopay, custom roles (RBAC), analytics
3. Member app: Capacitor Android + iOS PWA, offline sync, admin-controlled cards and push
4. Storage policy and on-device media compression (images, video), R2 uploads
5. Group chat on Durable Objects
6. Courses, coupons, certificates
7. WhatsApp, SMS, OTP, voice reminders (after DLT and Meta approval)
8. Live classes on Cloudflare Realtime, device-only recording, optional transcription
9. AI assistant in admin and member apps

Details, tool choices and costs are in `docs/ROADMAP.md`.
