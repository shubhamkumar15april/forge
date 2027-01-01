# Live classes and meetings

Phase 8, built in December 2026. Staff open **Live Classes** in the portal; students join from **Live classes** in the student app. Video and sound go through Cloudflare Realtime, recordings go only to the computer that makes them.

## Go live, in this order

1. Apply the migration `20261230000400_live_meetings.sql` to Supabase. It only adds things.
2. In the Cloudflare dashboard open **Realtime > Serverless SFU** and create an application. Copy its **App ID** and **App Secret**. The secret is shown only then.
3. Optional but recommended: **Realtime > TURN Server > Create**. It gets video through strict office, hostel and mobile networks. Copy its ID and secret; the secret is shown only once.
4. In `client/`, store them as Worker secrets. Each command asks for the value:

   ```sh
   npx wrangler secret put FORGE_REALTIME_APP_ID
   npx wrangler secret put FORGE_REALTIME_APP_SECRET
   npx wrangler secret put FORGE_TURN_KEY_ID        # optional
   npx wrangler secret put FORGE_TURN_KEY_SECRET    # optional
   ```

5. Deploy (`npm run cf:build`, then `npm run cf:deploy`). This also creates the new `MeetingRoom` Durable Object.
6. Build and install a new Android app. Older ones have no camera permission and no class reminders.
7. Hold a short test class with a phone on mobile data.

Until step 4 the page says that video is not switched on; scheduling and inviting already work.

## What it can do

| Kind | Who is seen and heard |
| --- | --- |
| Class | Students see the hosts. Hosts see every student who turns the camera on. Students speak when the host allows it |
| Meeting | Everyone sees and hears everyone: one to one, parents, small groups |
| Broadcast | Only the hosts |

- **Who can come in**: every student of the branch, or only invited ones (students, batches or dance styles). Anyone else who opens the link waits until a host presses **Admit** or **Refuse**. Someone who was removed has to be admitted again.
- **Share link**: hosts find **Share link** at the top of the room, and the link button next to each class on the Live Classes page. It works for anyone, with or without a student login: they type a name, see "(guest)" next to it, and wait to be admitted. A signed-in student who opens it goes to the class in the student app.
- **Anyone with the link can join**: a host can switch this on inside the class, in the Share panel. People then come straight in, including those already waiting (not those a host refused or removed). It is off at the start of every class and applies only to that one. **Lock the class** still keeps everyone new out.
- Treat the link like a key: whoever has it can knock. It stops working when the class ends or is cancelled. Guests count towards the free video limit, are limited to 40 in a room, never get a direct call (so they can't see anyone's internet address), and appear by name in **Who came**.
- **Alerts**: an invitation, a reminder before the start, "starting now" when the host opens it, and a note when it moves or is cancelled. iPhones and browsers get pop-ups when alerts are on. The Android app reminds from the phone itself, for classes it already knows about; an invitation at the last minute shows up there when the app is next opened, because pop-ups from the server need a Firebase project.
- **In the class**: camera, microphone, screen sharing with sound, chat, raised hands, reactions, spotlight, pin, mute all, permissions per student or for all, lock, inviting more students, a music mode for the host's microphone, end for everyone.
- **Afterwards**: who came, for how long, and who was invited but did not.
- **Roles**: `live.manage` schedules, invites and runs every class; `live.host` runs the classes someone hosts or helps with; `live.record` may record.

Up to 150 people fit in one room. Pictures come in pages of 9 (4 on phones); whoever spoke lately moves to the first page. Staff can choose 4, 9, 16 or 25.

## The free limit

Cloudflare gives 1,000 GB a month to all of the account, SFU and TURN together, then charges $0.05 per GB (checked 30 December 2026). Only video sent **to** viewers counts.

| Quality | One person watching for an hour | 1,000 GB is about | A 1 hour class with 20 students | With every saving off |
| --- | --- | --- | --- | --- |
| Small (360p) | 0.15 GB | 6,600 student hours | 3 GB | 0.25 GB |
| Standard (720p) | 0.43 GB | 2,300 student hours | 9 GB | 0.7 GB |
| Full HD (1080p) | 0.68 GB | 1,450 student hours | 14 GB | 1.15 GB |

These are upper estimates: small screens and weak connections receive a smaller picture. In a class where students turn cameras on, the hosts receive those as well. A one to one call that connects directly uses nothing.

### Video and data settings

**Live Classes > Video and data** sets how every class of the branch starts (`live.manage`). A host can change the same things inside a class, under **Settings**, for that class only. Everything is on by default.

| Setting | On | Off |
| --- | --- | --- |
| Save data | Hosts 24 pictures a second, students 20, and 70 % of the bits when the newer format is used. Small tiles ask for smaller pictures | 30 and 24 pictures a second at the full bitrate |
| Newer video formats | VP9 for cameras, AV1 for shared screens (VP9 when shared with sound). If one browser cannot show or make them, the class goes back to VP8 by itself | VP8, which every device can play |
| Send no sound while nobody speaks | A quiet microphone sends about 1 kbps. Music mode always sends everything | About 14 kbps |
| Connect two people directly | See below | All video goes through Cloudflare |
| Shared screens | Automatic: 5 pictures a second for slides, 24 when shared with sound | 5, 15 or 30, always |
| Pictures on one page | 9 | 4, 16 or 25 |

Video that nobody can see is not sent to them: other pages, other tabs (after five seconds) and the app in the background. The sound goes on.

What the stand-in for Cloudflare sent on 30 December 2026, with everything off and with the defaults. The picture was a moving 720p film:

| | Off | Defaults |
| --- | --- | --- |
| A class, each student with the host large | 1,530 kbps | 960 kbps |
| A meeting of three, all cameras on, in total | 4,560 kbps | 2,490 kbps |
| Two people, both cameras on, in total | 2,420 kbps | 0 |

VP9 at 70 % of the bits scored the same as VP8 in picture comparisons (SSIM 0.976 for both at 720p).

### Direct calls

When exactly two people are in a class and at least one is a host, their apps connect straight to each other and leave Cloudflare's video server. If their networks do not allow that, the call goes through Cloudflare's TURN relay, which counts, or stays on the video server. When a third person comes in, everyone moves to the video server without a break, and back when that person leaves.

In a direct call the two devices see each other's internet address, as in most calling apps. Switch the setting off if the academy does not want that. Two students alone in a room are never connected directly.

Forge adds up what every app received and **stops at 950 GB**, so that Cloudflare never sends a bill. Set `FORGE_LIVE_MONTHLY_GB` to change that. The count comes from the apps, so compare it with the Cloudflare dashboard in the first month.

## Recording

The person who records first chooses a folder on their own computer (Chrome or Edge). The browser remembers it. The class is drawn into one picture (shared screen, spotlight or host; students only when asked) with everybody's sound, encoded on that computer and written to the folder as an ordinary `.mp4` while the class goes on. Nothing is uploaded. HD takes about 1.2 GB of disk an hour, Full HD 2.1 GB. Everyone sees that the class is recorded.

- The file is saved again from time to time, so a crash loses about the last ten minutes at most.
- Other browsers (Firefox, Safari, phones) cannot write to a chosen folder. There the file is downloaded at the end, so keep those recordings short.
- **Live Classes > Recordings** plays, lists and deletes the files of that folder.
- To let students watch one again, upload it as a course lesson.
- Ask guardians before you record children. Student pictures are off by default for this reason.

## How it works

- `client/worker/meeting-room.mjs`: one Durable Object per class. It holds who is in, who waits and what each person may do. It makes all calls to Cloudflare Realtime, so no app ever sees the secret or another person's track address, and a student who is not admitted gets nothing.
- `client/src/server/features/meetings.ts`: scheduling, invitations, tickets (signed, one minute to connect), attendance. `runMeetings` runs with the two-minute scheduler, sends reminders and closes classes that were left open.
- `client/src/lib/meetings`: `engine.ts` (WebRTC, two connections: up and down, cameras in three sizes), `direct.ts` (the connection between two people; the room only passes on the descriptions), `quality.ts` (sizes, bitrates, formats), `recorder.ts`, `folder.ts`, `layout.ts`. `client/src/components/meetings` is the room, shared by the portal and the student app.
- The camera and microphone are allowed only on `/live/*` and `/app/*` (`next.config.ts`, `public/_headers`).

## Tests

`meetings.db.test.ts` (invitations, reminders, rights, attendance; needs `FORGE_TEST_DATABASE_URL`), `meeting-room.test.ts` (the Durable Object in the Workers runtime) and `meetings.test.ts` (layout, recording names, reminders). Video itself was tried with several Chromium browsers and a small local stand-in for Cloudflare Realtime. Not tried yet: VP9 and AV1 through the real Cloudflare Realtime (its limits page lists both), Safari and Firefox, and direct calls between real phones.

## Not built

Breakout rooms, whiteboard, polls, captions and transcription, background blur, dialling in by phone, and pop-up invitations in the Android app (needs Firebase).
