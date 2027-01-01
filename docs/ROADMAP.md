# Forge for dance academies: roadmap

Last updated 12 December 2026 (revised: on-device compression and device-only class recordings). Prices and free-tier limits were checked on that date from the vendors' own pricing pages (links at the end). Anything marked **(guess)** is an estimate or an assumption that has not been checked against a vendor or the code, and should be confirmed before you rely on it.

This plan turns the existing Forge gym app into a dance academy platform. It does not throw the app away. Most of the hard back-office work (members, plans, billing, attendance, branches, biometrics, audit, MFA) is already built and tested, so the plan reuses it and adds what is missing.

---

## 1. What you do now (this week)

1. **Put the code in a GitHub repository.** The uploaded folder has no git history. Create a private repo, push `forge/` to it, and connect it to this project ([Connect GitHub](https://claude.ai/connect-github)). Every later phase is then delivered as a pull request you can review, and nothing is lost if a laptop dies.
2. **Keep `AGENTS.md` at the repo root.** It is written (see `AGENTS.md` next to this folder's `README.md`). Claude Code, Codex, Cursor and similar agents read it before they touch code. A one-line `CLAUDE.md` imports it so Claude Code picks it up too.
3. **Start the slow paperwork in parallel**, because each item takes days to weeks and blocks a later phase:
   - DLT registration (entity, headers, templates) with an Indian telco portal, for SMS. Needed by Phase 7.
   - Meta Business verification and a WhatsApp Business number. Needed by Phase 7.
   - Payment gateway KYC (Razorpay or Cashfree are the usual choices in India **(guess: you are in India, based on DLT)**). Needed by Phase 2.
   - TimeWatch: ask your vendor whether the iDMS API can set a user's **validity window** or **enable/disable** a user without deleting them. Needed by Phase 1. **(guess: the current code only uses `AddUser`/`DeleteUser`/`GetUserDetails`.)**
4. **Run Phase 0** (below) as the first coding task.

---

## 2. What the app already has

Forge is a Next.js 16 app served from Cloudflare Workers (via OpenNext), talking to Supabase Postgres through Hyperdrive. Supabase Auth checks passwords; Forge keeps its own sessions, roles and branch assignments.

| Area | Already in Forge | Gap for the academy |
| --- | --- | --- |
| Members, enrollment, plans, freeze, renewals | Yes | Dance wording; batches; parents/guardians |
| Billing, invoices, payments, refunds | Yes, plus HMAC-verified payment webhooks | Online checkout, UPI AutoPay, coupons |
| Attendance, classes, bookings | Yes, with in-person / Google Meet / Zoom / hybrid delivery | Styles, levels, batches, make-up classes |
| Branches | Yes. Every table is branch-scoped; staff are assigned via `user_branches` | Cross-branch "super admin" reports |
| Roles | Fixed list: `owner`, `manager`, `reception`, `trainer`, `member` | Custom roles with granular permissions |
| Biometrics | TimeWatch iDMS connector per branch: device list, time sync, punch log ingestion, member sync, review queue | Time-window rules, fee-overdue auto-block, manual overrides |
| Messaging | Durable SMS/WhatsApp/email reminder queue with consent and retry; provider credentials encrypted | Real provider adapters, OTP, templates editor, voice calls |
| Member portal | Yes (`/portal`) | Real member app (Android + iOS PWA), offline data |
| PWA | Service worker caches only the static shell and **never** business data (deliberate, for shared front-desk PCs) | Offline data for the member app only |
| Backups | `scripts/backup.mjs` (encrypted dump) and a recovery runbook | Scheduled, off-site, alerting |
| Gym-only screens | Workouts, fitness assessments, inventory, assets | Repurpose (see Phase 0) |

Note: several docs (`docs/STATUS.md`, `docs/ACCEPTANCE.md`) still describe an older .NET backend. Treat them as history; the code and `docs/ARCHITECTURE.md` are the source of truth.

---

## 3. The free-tier budget, honestly

The stack is Cloudflare (free) + Supabase (free). These are the limits that matter for your goals.

| Service | Free allowance | What it means for you |
| --- | --- | --- |
| **Supabase Postgres** | 500 MB database, 5 GB egress/month, 1 GB file storage (50 MB max upload), 200 concurrent Realtime connections, 2M Realtime messages, **no backups**, **project pauses after 1 week without activity** | Fine for a few thousand students' records. Too small for media or chat history. Every read costs egress, so the apps must cache. |
| **Cloudflare Workers** | 100k requests/day, **10 ms CPU per request** | Plenty for the app. 10 ms CPU rules out FFmpeg, image re-encoding or heavy work inside a Worker. |
| **Cloudflare R2** | 10 GB storage, 1M writes, 10M reads/month, **free egress**. After: $0.0185/GB-month | Your "free 10 GB". Good for images, documents, backups, short videos. Roughly 3–4 hours of course video at three qualities **(guess)**. |
| **Durable Objects** | 100k requests/day, 5 GB SQLite storage, WebSocket hibernation | The best free home for group chat (keeps chat off Supabase entirely). |
| **D1 / KV / Queues** | D1 5 GB; KV 100k reads/day; Queues 10k ops/day | Small caches and job queues. |
| **Workers AI** | 10,000 neurons/day free | Free-ish chatbot (small models) and Whisper transcription ($0.000513/audio minute, about ₹0.05). |
| **Cloudflare Realtime (SFU + TURN)** | **1,000 GB/month free**, then $0.05/GB | Live classes. One student watching 720p for an hour is roughly 0.7 GB **(guess)**, so about 1,400 student-hours a month free. |
| **Cloudflare Images** | 5,000 transformations/month | Resizing thumbnails on the fly. |

### What cannot run on Workers + Supabase free

- **Server-side FFmpeg transcoding.** Workers have 10 ms CPU and no binaries. The plan avoids it: every image and video is compressed on the sender's phone or PC before upload (Phase 4).
- **A LiveKit media server.** LiveKit is a long-running Go server; Workers cannot host it. LiveKit Cloud's free plan gives 5,000 participant-minutes/month (one 20-student hour-long class uses 1,200), and its next plan is $50/month. Cloudflare Realtime is the better fit (Phase 8).
- **`pg_dump` backups.** Must run somewhere with a real process (GitHub Actions free minutes, or a PC). See Phase 0.

### Two costs worth paying once real money flows

- **Supabase Pro, $25/month.** Removes the 1-week pause, adds daily backups, 8 GB database, 250 GB egress. Recommend switching when fees are collected online.
- **Workers Paid, $5/month (guess: price not re-checked).** Removes the 10 ms CPU ceiling (up to 30 s), and unlocks Cloudflare Containers for FFmpeg. Not needed for this plan, since media is compressed on the device.

---

## 4. Phases

Each phase is shippable on its own. Order is chosen so that money-critical and data-safety work comes first and the paperwork-gated items come once approvals land.

### Phase 0: Foundation (1–2 weeks)

- Rename gym concepts to dance in UI text (keep table names to avoid risky migrations): Trainers → Instructors, Workouts → Practice plans, Assessments → Grading / skill reviews, Inventory → Costumes & merchandise, Assets → Studio equipment.
- New core data: **dance styles** (Bharatanatyam, Kathak, Hip-hop, Contemporary, Bollywood, Ballet…), **levels**, **batches** (style + level + age group + days/times + room + instructor + capacity). Classes belong to a batch.
- **Guardians**: a parent account linked to one or more child members; fees, reminders and app access go to the guardian for minors.
- Scheduled **encrypted backups**: a GitHub Actions nightly job runs `scripts/backup.mjs` and uploads to a private R2 bucket; keep 30 days. A weekly job also hits `/api/health` so Supabase never pauses.
- **Monitoring**: Workers observability is already on. Add Sentry free tier for front-end crash reports **(guess: free tier limits not checked)** and a free uptime check on `/api/health` with email/Telegram alerts.
- Lottie setup (goal 9): add the `@lottiefiles/dotlottie-react` player, a small library of `.lottie` files stored in R2, and a `motion` setting that honours "reduce motion". The LottieFiles MCP is already connected in Claude Code to search animations.

### Phase 1: Biometric access rules (goal 1) and branches (goal 8)

**Built (Dec 2026).** How it works: [ACCESS_RULES.md](ACCESS_RULES.md). Still open: confirm TimeWatch validity support to switch branches to `validity` mode.

Branch-scoped connectors, devices and member mappings already exist. Add:

- **Access windows**: allowed days and time ranges per batch, overridable per member (e.g. "Mon/Wed/Fri 17:00–19:00").
- **Fee-overdue block**: a branch setting "block after N days unpaid". The existing `graceDays` branch policy is the natural home.
- **Manual overrides**: block, unblock, or extend a window until a date, with a reason; every change goes to the audit log.
- **Enforcement engine**: one function decides `allowed / blocked + reason` for a member at a time. A scheduled job (Supabase `pg_cron` already runs maintenance; Cloudflare Cron Triggers are free too) runs every few minutes, finds members whose state changed, and pushes the change to the TimeWatch device through iDMS. A payment webhook triggers an immediate unblock.
- **Fallback if iDMS cannot set validity windows**: enforce at punch time instead (log the punch, flag "entered outside window", alert reception) and use `DeleteUser`/`AddUser` only for fee blocks. **(guess: depends on the vendor answer in step 1.)**
- Super admin view across branches.

### Phase 2: Payments, RBAC and analytics (goal 7)

> Built in December 2026 with Razorpay: payment links, autopay, who took each desk payment, payment alerts and a nightly summary, custom staff roles and the analytics page. See [PAYMENTS.md](PAYMENTS.md). Still open: pop-up alerts in the Android app (needs Firebase).

- **Gateway**: Razorpay (or Cashfree) adapter behind the existing payment-connector settings. Checkout links on invoices, **UPI AutoPay / e-mandate** subscriptions for monthly fees, webhooks into the existing reconciliation. Fees are typically about 2% per transaction **(guess: check your negotiated rate)**.
- **Custom roles**: keep the five built-in roles as presets, add a `role_permissions` table with keys like `billing.refund`, `members.export`, `biometrics.override`. Only the owner (super admin) can create roles and assign them per branch.
- **Analytics**: revenue by branch/style/batch, collections vs dues, attendance heat-map, churn and renewal rate, lead conversion. Build them from pre-aggregated daily summary tables refreshed by cron, so dashboards do not scan raw tables on every view (saves Supabase reads).

### Phase 3: Member app, Android + iOS (goal 3 and 9)

> Built ahead of Phase 2 in December 2026: app, offline sync, admin-controlled home screen, banners, events and Android build. See [STUDENT_APP.md](STUDENT_APP.md). Still open: push notifications and Google Play release.

- **One codebase, two shells.** Build a separate client-only member app (React + Vite, or a static Next.js export) that talks to the existing `/api/v1`. Wrap it with **Capacitor** to produce the Android APK in Android Studio, and serve the same build as an installable **PWA** for iPhone users. Capacitor gives native push (Firebase Cloud Messaging, free), file cache and a splash screen. **Recommended over a plain WebView or a Trusted Web Activity** because you want proper offline data and push.
- **Offline first**: all member data (profile, schedule, fees, announcements, cards, chat history) is kept in IndexedDB (or Capacitor SQLite). The app always paints from cache and only calls the server when online **and** the data is stale. Use a single `GET /api/v1/app/sync?since=<cursor>` endpoint that returns only changed rows, with ETags, so one app open costs one small request instead of ten.
- iOS PWA push works on iOS 16.4+ when the app is added to the Home Screen **(guess: verify current iOS behaviour)**.
- **Admin-controlled home screen**: a "cards" table (type, title, body, image, Lottie animation, CTA link, audience: branch/batch/style, start/end dates, order). Events from the existing announcements screen publish as cards and as push notifications.
- Keep the admin portal's strict no-cache policy; it is used on shared desk PCs.

### Phase 4: Storage and media (goals 2 and 5)

> Partly built in December 2026: on-device photo and video compression with an HD switch, video uploads to R2, a 9 GB cap and clean-up of unused files (see [STUDENT_APP.md](STUDENT_APP.md)). Differences from the plan below: one 720p rendition, no ffmpeg.wasm fallback and no Android plugin (the Android app uses the same WebCodecs path). Still open: per-upload-type "link only" settings, course renditions and protected playback.

- **Storage policy setting** per branch: for each upload type (chat media, course video, documents, gallery) the admin chooses **"link only"** (Google Drive / YouTube unlisted / any URL) or **"direct upload"** (R2), with a size cap. Show remaining R2 quota on the settings page.
- **Uploads** go browser → R2 directly with short-lived presigned URLs, so files never pass through Workers CPU or Supabase.
- **All compression happens on the sender's device. There is no server transcoding.** This is free, keeps Workers inside the 10 ms CPU limit, and works with Cloudflare + Supabase free because the server only ever receives the already-small file.
- **Images**: resize and re-encode in the app before upload (Canvas/OffscreenCanvas to WebP, or AVIF where supported; max 1600 px on the long side, quality about 0.8). A 5 MB phone photo usually becomes 200–400 KB with no visible loss **(guess)**.
- **Video, used for chat media and course modules:**

| Where | Tool | Why |
| --- | --- | --- |
| Android APK | **Media3 Transformer** (Android's MediaCodec hardware encoder) through a small Capacitor plugin | Uses the phone's hardware encoder: fast and easy on the battery. Usually quicker than real time **(guess)** |
| Browser / iOS PWA / desktop admin | **WebCodecs** (`VideoEncoder`, hardware-backed) with a muxer library such as Mediabunny **(guess: pick the library at build time)** | Near-native speed in Chrome, Edge and Android WebView. Safari support is newer, so test it on the iPhones you use **(guess)** |
| Fallback when WebCodecs is missing | **ffmpeg.wasm** | Works everywhere but is slow (several times slower than real time) and is about a 30 MB download **(guess)**. Load it only when needed |

  - **Presets** (admin can edit them in settings):
    - **Chat**: one 720p H.264 MP4 at about 2–2.5 Mbps with 128 kbps AAC audio. A 1-minute phone clip drops from about 100 MB to about 18 MB **(guess)**.
    - **Course modules**: two renditions, 480p (about 1 Mbps) and 1080p (about 4–5 Mbps). Fast dance footwork needs a higher bitrate than talking-head video, so do not go below these numbers. The player picks a rendition based on the connection. Real HLS segmenting can come later, and the same on-device encoder can produce the segments.
    - Keep the original frame rate (do not drop 60 fps to 30 for dance), and use a two-pass or "quality" mode where the encoder supports it.
  - The admin sees a before/after size and a preview before sending, and can choose "send original" for short clips.
  - The compressed file then goes to R2 (presigned upload) or, under the "link only" policy, the admin pastes a Drive/YouTube link instead.
- **Storage maths**: at these presets, 10 GB of R2 holds about 4–5 hours of course video (both renditions) or several hundred chat clips **(guess)**. Move large course libraries to "link only" (unlisted YouTube or Drive) or to Cloudflare Stream later if you outgrow it.
- **Protected playback** means signed, expiring R2 URLs checked by a Worker, plus an on-screen watermark with the student's name. It is not studio-grade DRM, and screen recording cannot be fully prevented.

### Phase 5: Group chat (goal 3)

- WhatsApp-style groups per batch/branch/custom. **Run chat on Cloudflare Durable Objects** with hibernating WebSockets: one object per group, messages stored in its SQLite (5 GB free). This keeps chat traffic and storage completely off Supabase and away from the 200-connection Realtime limit.
- Rules enforced server-side: members can send text and links only; admins/instructors can send media (stored in R2, compressed as in Phase 4). Read receipts, mute, admin-only "announcement" groups, report/delete message.
- App caches chat history locally and only fetches messages after the last one it has.

### Phase 6: Courses (goal 6)

> Built in December 2026: courses, chapters, video lessons, previews, price, days to watch, coupons, progress, and encrypted offline viewing (see [STUDENT_APP.md](STUDENT_APP.md#courses)). Differences from the list below: one size per video (HD or not) instead of two, access is a row in `course_access`, and certificates, quizzes, PDF lessons, reviews and referral codes are not built.

- Courses → sections → lessons (video, PDF, Lottie, quiz). Draft/published, price, validity (lifetime or N days), preview lessons.
- Purchase in the member app via the Phase 2 gateway; access is a row in `course_enrollments`.
- **Coupons**: percentage or flat, max uses, per-user limit, date window, applies to courses/plans, first-purchase only, referral codes.
- Progress tracking, completion certificate (PDF), reviews.

### Phase 7: SMS, WhatsApp, OTP and voice reminders (goals 10 and 11)

Gated on DLT and Meta approval (start in step 1).

- **WhatsApp**: Meta Cloud API directly (no reseller fee). India rates: utility and authentication about ₹0.115 per message, marketing about ₹0.86, plus 18% GST. From 1 October 2026 service replies are also charged, with 1,000 free per number per month.
- **SMS**: a DLT-compliant provider (MSG91, Fast2SMS, Exotel and others); roughly ₹0.15–0.25 per SMS **(guess)**.
- **OTP**: WhatsApp authentication first, SMS fallback.
- **Admin-configurable**: templates with variables, which events fire them (fee due in N days, overdue, class cancelled, birthday), channels per event, quiet hours, opt-out. The existing reminder queue and consent table are the base.
- **Voice calls with your voice** (goal 11): clone your voice in ElevenLabs (cloning needs a paid plan **(guess)**; Starter is $6/month for 75,000 characters, Flash TTS about $0.04 per 1,000 characters). To keep cost tiny, **pre-render** each reminder once and reuse it, rendering only the variable parts (name, amount, date) or using generic wording. A telephony provider with an Indian virtual number (Exotel, Plivo, Twilio) plays the audio. Indian rules on automated calls change often; confirm with the provider which number series and consent you need **(guess)**.

### Phase 8: Live classes (goal 4)

> Built in December 2026 on Cloudflare Realtime: classes, meetings and broadcasts, invitations and reminders, a waiting room, host controls, attendance and recording to a folder on the computer. See [LIVE_CLASSES.md](LIVE_CLASSES.md). Differences from the plan below: recording uses WebCodecs and writes straight into the chosen folder, and recording is for computers, not the Android app. Transcription is not built.

- **Recommended: Cloudflare Realtime SFU + TURN** (1,000 GB/month free) with signalling through a Durable Object. Supports 1:1 and many-to-many; for big classes use a teacher-broadcast layout where students subscribe to the teacher at high quality and to each other at thumbnail quality (adaptive subscriptions).
- Keep the existing Google Meet / Zoom delivery modes as a fallback.
- **Alternative**: self-host LiveKit on a small VPS (roughly $5–10/month **(guess)**) if you want LiveKit's SDKs and recording features.
- **Recording is saved only to the device, never to Cloudflare or any online storage.** A "Record" button (admin/instructor only) records the class on the device that pressed it:
  - It uses the browser's `MediaRecorder` on the class's audio and video (the teacher's camera plus the main student tiles, mixed on a canvas). In the Android app, the Capacitor shell can record the same stream.
  - Chunks are written to disk as the class goes (Origin Private File System in the browser, app storage on Android), so a 2-hour class does not run out of memory and a crash only loses the last few seconds.
  - When the class ends, the file is saved: in Android to a chosen folder or the gallery; on desktop Chrome/Edge to a folder you pick (File System Access API) or as a download; on iPhone through the Share sheet ("Save to Files") **(guess: iOS PWA file saving is more limited, so test it)**.
  - Optional: compress the recording on the device afterwards with the Phase 4 encoder to shrink it before archiving.
  - Everyone in the class sees a red "Recording" indicator, and recording a minor's class requires the media consent from Phase 0's guardian setup.
  - Trade-off: a recording lives only on that one device. If students should rewatch it, the admin uploads a compressed copy as a course module (Phase 6) or shares a Drive link.
- **Transcription (manual toggle)** works from the local recording:
  - **Free, fully offline**: run Whisper on the device (e.g. transformers.js or whisper.cpp with a small model). It is slow on phones and fine on a laptop **(guess)**.
  - **Fast, low cost**: send only the audio to Workers AI Whisper at $0.000513 per minute (about 3 cents per hour). The audio is processed and not stored. The transcript text is saved; the recording is not.
  - Optional summary by the Phase 9 model.
- Class chat during the live session reuses the Phase 5 Durable Object.

### Phase 9: AI assistant everywhere (goal 12)

- **Model choice**: Workers AI small models for free daily use (10,000 neurons/day), and **DeepSeek `deepseek-flash`** for better answers at $0.15 input / $0.60 output per million tokens off-peak (cache hits $0.003). A typical question costs a fraction of a paisa.
- **Member app**: answers about schedules, fees, policies and course content, using retrieval over your FAQ/policies (Cloudflare Vectorize or a small pgvector table).
- **Admin portal**: "who hasn't paid in Kathak this month?" style questions answered through read-only tool calls to `/api/v1`, always with the asking user's own permissions.
- Per-user daily limits and caching of common answers to cap spend.

---

## 5. Extra ideas for a dance academy

Pick any of these into a phase when you are ready.

- **Trial class booking** from a public page, feeding the existing Leads module.
- **Recitals and shows**: event pages, ticket sales (gateway), seat map, participant lists per item, rehearsal schedule, backstage checklist.
- **Costumes**: size chart per student, costume orders per recital, rental with deposit and return tracking (repurposes Inventory).
- **Grading and exams**: level syllabus per style, exam registration, marks, certificates, parent-visible progress report.
- **Practice videos**: instructor uploads the choreography of the week to the batch; optional student practice submission with instructor feedback (a controlled exception to "no media from users").
- **Make-up classes and waitlists** when a batch is full or a student misses a class.
- **Sibling and family discounts**, referral rewards.
- **Media consent for minors** before photos/videos appear in the gallery or social media.
- **Studio/room booking** for private rehearsals.
- **Substitute instructor** workflow and instructor payroll by classes taught.
- **Attendance streaks and badges** with Lottie celebrations in the app.
- **Birthday and anniversary wishes** via the Phase 7 templates.
- **Competition registrations** with group/solo entries and fee collection.

---

## 6. Rough monthly cost at small scale (guess)

| Stage | Cost |
| --- | --- |
| Phases 0–3 on free tiers | ₹0 (plus gateway % per payment) |
| Going live with online fees | Supabase Pro $25 |
| Media (on-device compression, R2) | ₹0 within 10 GB; $0.0185/GB-month beyond |
| Optional: Cloudflare Stream if the course library outgrows R2 | + about $10–50 depending on hours and views |
| WhatsApp reminders for 500 students, 4 per month | about ₹230 + GST |
| Voice reminders | ElevenLabs $6 + telephony per-minute charges |
| AI assistant | under $5 for typical usage |

---

## 7. Decisions still open

- **Video**: decided 12 Dec 2026: compress on the device (Android MediaCodec, WebCodecs, ffmpeg.wasm fallback) and store on R2 or as links. Live-class recordings are saved only on the recording device. Cloudflare Stream stays an optional later upgrade.
- **When to move to Supabase Pro**: recommended at the start of online payments.
- **TimeWatch iDMS capabilities**: decides how Phase 1 enforcement works.

## Sources

- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Cloudflare Stream pricing](https://developers.cloudflare.com/stream/pricing/)
- [Cloudflare Realtime SFU/TURN pricing](https://developers.cloudflare.com/realtime/sfu/pricing)
- [Cloudflare platform pricing (Workers, DO, D1, KV, Queues, Workers AI, Images, Containers)](https://www.cloudflare.com/pricing/)
- [Workers AI Whisper large v3 turbo](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo)
- [Supabase pricing](https://supabase.com/pricing)
- [LiveKit Cloud pricing](https://livekit.com/pricing)
- [DeepSeek API pricing](https://api-docs.deepseek.com/quick_start/pricing)
- [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
- [WhatsApp Business API pricing in India (MyOperator summary of Meta rates)](https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026)
