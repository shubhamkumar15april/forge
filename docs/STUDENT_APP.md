# Student app

One app, two builds, from `client/student-app` (Vite and React):

| Build | Command (in `client/`) | Where it goes |
| --- | --- | --- |
| iPhone and browsers (PWA) | `npm run app:build`, also part of `npm run build` | `public/app`, served at `/app/` |
| Android | `npm run app:android` | `android-web`, copied into the Android project in `android/` by Capacitor |

Staff control it on **Studio → Student App** (`/student-app`), with a live preview in light and dark. Only Super admins and Branch admins can change it.

| Tab | What it controls |
| --- | --- |
| **Design:** Home screen | Sections, the coloured summary cards (which, names, order) and quick links |
| Side menu | Lines, names, icons and order, plus links of your own. Page headings follow these names, so "Practice plan" can be called "Workout plan" here. Home cannot be hidden |
| Look | Light or dark for students who have not chosen, card colours, lettering, text size and animation |
| Banners | Text banners, or "Show only the picture" for ready-made posters (best at 2:1, for example 1200 × 600) |
| **Content:** Shout outs | A title, up to 10 students with a note each, and optionally ranked places. Other students see a first name and an initial |
| Practice plans, Diet plans | Days or meals with lines students tick off. Ticks stay on the phone and start again every day |
| Videos | An uploaded video, or a YouTube, Google Drive or other https link, grouped under headings |
| Events | Events and who is coming |
| Notifications | Messages under the bell, now or at a set time |
| **Requests:** Slot booking | Weekly times students can book (personal training, studio practice, trials), limits, closed days, and who has booked |
| Leave | Approve or decline requests, with a note to the student |
| **Settings:** Payments | The academy's UPI ID and a note for the Payments screen |
| Group chat | What students may send, photos and videos for each group separately, and whether there is a group for the whole academy. Super admins and Branch admins only. Messages themselves are on the staff **Group Chat** page; see [Group chat](#group-chat) |

Shout outs, plans, videos, notifications and slots go to everyone or to any mix of batches, dance styles and single students.

Things to know:

- **UPI payments** go straight from the student to the academy's UPI ID. The app cannot see them, so staff record them in Payments & Invoices.
- **Leave** does not change attendance, class bookings or fees. It tells the academy and gives the student an answer.
- **The bell** is built on the phone from what the app already holds (announcements, notifications, shout outs, new plans and videos, leave answers, cancelled bookings, unpaid fees), so it costs no request. It fills when the app updates; it is not a push message.
- **Slot booking** needs internet. Free places are asked for only when a student opens a slot.

The logo in the side menu and the academy's colour come from **Appearance & menu**.

## Turning it on

1. Apply `supabase/migrations/20261221000100_student_app.sql` and `20261222000100_student_app_menu.sql` **before** deploying. Sign-in and the app's update read columns they add.
2. Deploy: `npm run cf:build`, then `npm run cf:deploy`.
3. Give each student a login on the **Staff** page in the sidebar (`/accounts`): choose the role Student, pick the student, check the email and press Create login. Share the one-time password shown; the app asks the student to choose their own at first sign-in. A Student login marked "Not linked to a student" needs **Link student** before it can open the app. Staff logins are refused in the app.
4. iPhone: open `https://<your address>/app/` in Safari, tap Share, then Add to Home Screen.

## How offline works

- The app draws from the copy saved on the phone (IndexedDB), then sends one request: `GET /api/v1/app/sync?have=...`. `have` lists a hash of each part it holds (brand, content, personal). Postgres compares the hashes and returns only the parts that changed, so an up-to-date app costs one tiny response.
- It asks when it opens, when the student comes back to it, when the connection returns, when the student touches it and the last check is over a minute old, and when they tap Refresh in the side menu. New banners and other changes appear at that moment, with no page reload. It never polls: an app that lies open unused asks nothing.
- Pictures and animations are downloaded once and kept on the phone. The six built-in animations are inside the app.
- "I'm coming" works offline and is sent later.
- A new version of the PWA is fetched in the background. It is offered with an Update button, and otherwise used the next time the app opens. The preview on the staff page always loads the newest version.
- The app keeps a student signed in for 60 days without use, 180 days at most (`FORGE_APP_SESSION_IDLE_DAYS`, `FORGE_APP_SESSION_ABSOLUTE_DAYS`). Signing out deletes everything saved on the phone.
- **One device per student.** Signing in on a second phone (or in the student portal on a computer) ends the first sign-in and its alerts. The first phone hears of it on its next request: at once if it is in use, otherwise when it is next opened with a connection. It then deletes everything it had saved, course lessons included, and shows the sign-in page with the reason. While it stays offline it cannot know, so it keeps showing its saved copy (saved lessons stop after 30 days). Staff can stay signed in on several devices.
- The service worker covers `/app/` only. The staff portal keeps its no-cache policy.

## Photos and videos

Everything is made smaller **on the sender's own phone or computer** before it is sent. No server or paid service touches the file (code in `client/src/lib/media`).

| What | Without HD (the default) | With HD |
| --- | --- | --- |
| Photo | Longest side 1600 px, WebP (JPEG on Safari), usually under 600 KB | The original, up to 25 MB |
| Video | MP4, 720p, about 1.6 Mbps at 30 frames a second (about 12 MB a minute; more at 60), using the device's video chip where there is one | The original MP4, MOV or WebM, up to 500 MB |

HD is off again after every upload. In both cases the place, phone model and other hidden details are removed from the file.

How much smaller a video gets depends on the original. A 1 GB phone recording of about 8 minutes at 1080p comes out near 100 MB. A video that is already compressed (from WhatsApp or a download) shrinks little or not at all, and is then sent as it is. A browser that cannot shrink or open a video says so; iPhone HEVC videos are best sent from the iPhone itself. Keep the screen on while a video is being prepared.

## Uploads (optional)

Until this is set up, staff paste `https://` links and the upload buttons are hidden. Files go from the browser straight to Cloudflare R2; only the file name is stored in the database. R2 is free up to 10 GB; Cloudflare asks you to add an R2 subscription at checkout before the first bucket, and charges only past the free amount.

- Uploads stop at **9 GB** used. That is about 12 hours of video without HD.
- A file that nothing shows any more (a deleted video, a replaced picture) is removed the next time someone uploads, once it is two days old. So the bucket must belong to **this database only**: a second copy of Forge pointed at it would delete these files.
- The same bucket holds the photo and ID documents added on the staff **Add student** form, under `students/`. Staff open them through Forge, which hands out a link that lasts five minutes.
- Videos under Videos and in chat need the internet to play. Only [course lessons](#courses) can be saved on the phone.

1. Create a private R2 bucket, for example `forge-media`.
2. Create an R2 API token with Object Read & Write on that bucket only.
3. Set the bucket's CORS policy, with your own address:

   ```json
   [{ "AllowedOrigins": ["https://<your address>", "https://localhost"], "AllowedMethods": ["GET", "PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```

   `https://localhost` is the Android app, which needs it to send photos and videos in group chat and to play course lessons.
4. Add four Worker secrets with `npx wrangler secret put <name>`: `FORGE_R2_ACCOUNT_ID`, `FORGE_MEDIA_BUCKET`, `FORGE_R2_ACCESS_KEY_ID`, `FORGE_R2_SECRET_ACCESS_KEY`.

## Android

### Get an APK without Android Studio

GitHub → Actions → **Android student app** → latest run → download `student-app-test-apk`. It installs directly on a phone (allow "install unknown apps"). Test APKs built from 24 December 2026 on share one key, so a newer one installs over the last. If Android says "App not installed", the phone has a copy signed with another key: uninstall it once, then install again. Profile shows when the installed version was built. The workflow also opens the app on a virtual phone and saves a screenshot.

To build locally, install Android Studio, run `npm run app:android`, then `npx cap open android`.

### Name, id and server

They are in `client/student-app/app.config.json`. **Decide `appId` before the first Google Play upload; Google never lets it change.** The launcher icon is `client/android/app/src/main/res/drawable/ic_launcher_foreground.xml`; the iPhone icons are in `client/student-app/public/icons`.

### Google Play

1. Open a Google Play developer account. Google requires personal accounts created after 13 November 2023 to run a [closed test with at least 12 testers for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) before publishing.
2. Create an upload key once, and keep the file and password safe:

   ```sh
   keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```
3. Add repository secrets: `ANDROID_KEYSTORE_BASE64` (`base64 -w0 upload.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` if it differs.
4. Run the workflow by hand (Run workflow) and upload `student-app-google-play-bundle` to Play Console. The version number rises on its own.
5. Play Console also asks for a privacy policy link, the data safety form and a test login for the reviewers. The app already has "Delete my account" under Profile; check whether Play also wants a web page for deletion requests.

## Group chat

- **Groups.** Every batch has its own group (its id is the batch id), and there is one for the whole academy unless it is switched off under Settings → Group chat. Students added to a batch join its group unless staff untick the box; removing them from the batch removes them from the group. Staff can also add any student on the **Group Chat** page, or while adding a new student. An archived batch's group is closed.
- **Who may write.** Staff may send everything. Students may send what Settings → Group chat allows (photos and videos can differ per group). The chat server checks this for every message, and the API checks it again before it gives a student an upload link.
- **Who reads what.** Students see the groups they are in and each other's first name and initial. Instructors see the batches they teach and the academy group. Branch admins and front desk see every group, add and remove students and delete messages.
- **Where messages live.** One Cloudflare Durable Object per group, with its own SQLite (`worker/chat-room.mjs`), bound as `CHAT` in `wrangler.jsonc`. Supabase only holds which students are in which batch group (`forge.chat_members`). Opening a group costs one API request for a 60-second ticket; sending and reading then use the WebSocket at `/chat-socket`. Nothing polls. A group keeps its newest 5,000 messages and a phone keeps the newest 200.
- **Free plan.** Durable Objects allow 100,000 requests a day (20 incoming WebSocket messages count as one), 100,000 rows written and 5 GB stored. Sleeping sockets cost nothing.
- **Files.** Photos and videos are shrunk on the sender's device, then go straight to R2 under `chat/`. They count towards the 9 GB limit and are removed when their message is deleted. Uploads need the [R2 setup](#uploads-optional); text and links work without it.
- **Testing.** Durable Objects only exist in the Workers runtime: use `npm run cf:preview`, not `npm run dev`. `src/__tests__/server/chat-room.test.ts` runs the room in Miniflare.
- **Not built:** pop-up alerts for new messages, unread counts, read receipts and mute.

Staff with chat management can also press **New group** on the Group Chat page to make a group that has no batch, pick its students, and delete it later.

## Student logins

Adding a student (on its own, with an enrolment or from an enquiry) creates their app login unless the box is unticked: the username is their email and the first password is their mobile number without the country code. They are not made to change it; they can under Profile → Change password (12 characters or more). It needs an email and a phone, and each login needs its own email, so siblings sharing a parent's address get only one. The student's profile shows the login, has a button for students added earlier, and says whether the password is still the mobile number. Changing the student's email or phone later does not change the login. CSV import does not create logins.

A mobile number is easy to guess for anyone who knows the student. Sign-in attempts are limited, but ask students to change it.

## Courses

Staff make courses on the **Courses** page (Studio in the sidebar; permission `courses.manage`). A course has a price (0 is free), an optional number of days to watch, and lessons grouped in chapters. A lesson can be a free preview. Students see published courses on their home screen and under Courses in the menu.

**Turning it on:** apply `supabase/migrations/20261230000300_courses.sql` before deploying, set up [uploads](#uploads-optional), and install a new APK (it holds the part that locks lessons on the phone). Selling online also needs [Razorpay](PAYMENTS.md) with "students can pay" on.

### Uploading a lesson

- **HD is on by default** for lessons: 1080p at about 5 Mbps, about 38 MB a minute. With HD off it is 720p, about 13 MB a minute. This differs from chat, where HD is off and sends the original.
- The video is converted and encrypted on the uploader's own computer. Keep the page open until it is done. Chrome or Edge on a computer works best; a browser that cannot convert a video says so.
- One lesson may be up to 2 GB, about 50 minutes in HD or 2.5 hours without. The free 9 GB hold about 4 hours in HD or 12 hours without, shared with chat and other uploads.
- Replacing a video makes new pieces with a new key; the old ones are removed from storage.

### How lessons are protected

- A lesson is cut into pieces of about 8 seconds. Each is encrypted (AES-256-GCM) with that lesson's own key **before** it leaves the admin's computer. R2 and the phone only ever hold encrypted pieces.
- The key is stored encrypted with `FORGE_APP_SECRET`. The server gives it only to a signed-in student who has the course, with links that expire. **If that secret is ever changed, every uploaded lesson has to be uploaded again.**
- Saving for offline works only in the installed app (Android, or iPhone added to the Home Screen). Saved lessons do not appear in Files or Gallery.
- A saved lesson stops playing when the course is no longer the student's, and after **30 days** without internet. Turning the phone's clock back does not help. Signing out deletes all saved lessons.

| | Android app | iPhone (Home Screen app) |
| --- | --- | --- |
| Saved files | Encrypted, in the app's private storage | Encrypted, in Safari's private storage for the app |
| The key | Locked by a key inside the phone's Keystore, which cannot be copied off the phone | Held by Safari in a form scripts can use but not read |
| Screenshots and screen recording | Blocked while a lesson plays | **Cannot be blocked** |
| Saved lessons stay | Until removed or signed out | Safari may clear them when the phone is short of space |
| Needs | Android 8 or newer | iOS 17.1 or newer |

No app can do more than make copying hard: someone can film the screen with a second phone, and a skilled person with a rooted phone or a modified app who has bought the course can get at the video while it plays.

### Selling and Google Play

Google Play requires its own billing for digital courses sold inside the app. In India another payment method may be offered [only alongside Google's](https://support.google.com/googleplay/android-developer/answer/13306652?hl=en). Forge does what is allowed without it: it sells on the website and lets the app play what was bought, with [no payment link in the app](https://support.google.com/googleplay/android-developer/answer/10281818?hl=en). So:

- **Android app**: no price, no Buy button, no coupon and no payment link for courses. A course that is not the student's says so. Do not add prices or "buy on our website" to the texts of courses, banners or shout outs.
- **Website and iPhone app** (`https://<your address>/app/`): price, coupon and Buy. The student pays on Razorpay's page and the course appears by itself; it is then also in the Android app after its next update.
- **At the desk**: open the course, then Students, and give it for free or with an invoice.

**Coupons** take a percentage or an amount off, for one course or all, with start and end dates and an optional number of uses. Each student can use a coupon once. A coupon that makes the course free skips the payment.

### What it costs

No new service. A saved lesson is downloaded from R2 once (R2 does not charge for downloads) and played from the phone after that. The course list travels in the app's normal update. Opening a lesson online costs one API request, and one more for each 100 pieces (about 13 minutes) after that.

**Not built:** certificates, quizzes, PDF lessons, reviews, referral codes, a watermark with the student's name, and Google Play billing.

## Not built

Push notifications from the server in the Android app (they need a Firebase project). The phone itself reminds of live classes it already knows about, see [LIVE_CLASSES.md](LIVE_CLASSES.md). New banners and events appear when the student next opens or touches the app.
