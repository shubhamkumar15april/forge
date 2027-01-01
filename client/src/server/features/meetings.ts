import "server-only";
import { desk, staff } from "../domain/access";
import { boolean as bool, choice, instant, integer, json, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { hash, id, safeEqual, signature } from "../platform/crypto";
import { admitToRoom, endRoom, forgetRoom, meetingsReady, roomStatus, signMeetingTicket, type RoomReport } from "../platform/meeting-rooms";
import { audit } from "../services/audit";
import { idempotent } from "../services/idempotency";
import { collectorSql } from "./billing";
import { sendAlerts } from "./notifications";
import { student, studentNames, targetsInput } from "./student-app-shared";
import { can } from "../../lib/access/permissions";
import {
  EARLY_MINUTES, FREE_BYTES, GRID_CHOICES, MEETING_ACCESS, MEETING_FORMATS, MEETING_QUALITY, REMIND_CHOICES, SCREEN_CHOICES, videoOptions,
  type MeetingAccess, type MeetingFormat, type MeetingQuality, type MeetingTicket, type VideoOptions,
} from "../../lib/meetings/types";

/*
 * Live classes and meetings (phase 8). This file keeps the timetable and the guest list and
 * decides who gets a ticket. The room itself runs in a Durable Object (worker/meeting-room.mjs)
 * and the video on Cloudflare Realtime, so a class costs the database a handful of queries.
 */

const HOUR = 3_600_000;
const MAX_UPCOMING = 200;
const PAGE = 30;
const MAX_GUESTS = 200;

type Meeting = {
  id: string; branchId: string; title: string; details: string | null; format: MeetingFormat; access: MeetingAccess; targets: string[];
  hostId: string; staffIds: string[]; quality: MeetingQuality; startsAt: Date; endsAt: Date; remindMinutes: number;
  seriesId: string | null; status: "scheduled" | "live" | "ended" | "cancelled"; startedAt: Date | null; endedAt: Date | null;
  bytesUsed: number; version: number;
};
const fields = `m.id,m.title,m.details,m.format,m.access,m.targets,m.host_id AS "hostId",m.staff_ids AS "staffIds",m.quality,m.starts_at AS "startsAt",
  m.ends_at AS "endsAt",m.remind_minutes AS "remindMinutes",m.series_id AS "seriesId",m.status,m.started_at AS "startedAt",m.ended_at AS "endedAt",
  m.bytes_used::float8 AS "bytesUsed",m.version,coalesce((SELECT display_name FROM forge.users WHERE id=m.host_id),'Academy') AS "hostName"`;
/** $1 branch, $2 whether the caller runs every class, $3 the caller. */
const mine = "m.branch_id=$1 AND ($2::bool OR m.host_id=$3 OR $3=ANY(m.staff_ids))";
const scope = (context: Context) => {
  const a = identify(context);
  return [a.branchId, can(a, "live.manage"), a.userId];
};

async function find(context: Context, lock = false): Promise<Meeting> {
  const row = await context.db.one<Meeting>(`SELECT ${fields} FROM forge.meetings m WHERE ${mine} AND m.id=$4${lock ? " FOR UPDATE OF m" : ""}`, [...scope(context), context.params.id]);
  if (!row) missing("Live class not found.");
  return row;
}
function stillOpen(meeting: Meeting): void {
  if (meeting.status === "cancelled") conflict("This live class was cancelled.", "meeting-cancelled");
  if (meeting.status === "ended") conflict("This live class has ended.", "meeting-over");
}

// ---------- The free allowance ----------

const VIDEO_KEY = "live_video";

/** Cloudflare counts per calendar month (UTC) for the whole account, so this counts every branch. */
async function streaming(context: Context, branchId = identify(context).branchId): Promise<{ bytes: number; video: VideoOptions & { version: number } }> {
  const row = await context.db.one<{ bytes: number; video: unknown; version: number | null }>(`
    SELECT (SELECT coalesce(sum(bytes_used),0)::float8 FROM forge.meetings WHERE bytes_used>0 AND started_at>=date_trunc('month',now(),'UTC')) AS bytes,s.value AS video,s.version
    FROM (SELECT 1) x LEFT JOIN forge.settings s ON s.branch_id=$1 AND s.key='${VIDEO_KEY}'`, [branchId]);
  return { bytes: row?.bytes ?? 0, video: { ...videoOptions(row?.video), version: row?.version ?? 0 } };
}
/** How the branch's classes start. Classes that are running keep what they have. */
async function saveVideo(context: Context) {
  const a = identify(context);
  const body = await json(context, 1_024);
  const number = <T extends number>(value: unknown, name: string, allowed: readonly T[]) => allowed.find((n) => n === value) ?? invalid(`Choose ${name} from the list.`);
  const next: VideoOptions = {
    saver: bool(body.saver, "saver"), codecs: bool(body.codecs, "codecs"), dtx: bool(body.dtx, "dtx"), direct: bool(body.direct, "direct"),
    screenFps: number(body.screenFps, "the pictures a second", SCREEN_CHOICES.map((c) => c.key)), grid: number(body.grid, "the pictures on one page", GRID_CHOICES),
  };
  return context.db.transaction(async () => {
    const current = await context.db.one<{ version: number }>("SELECT version FROM forge.settings WHERE branch_id=$1 AND key=$2 FOR UPDATE", [a.branchId, VIDEO_KEY]);
    matchVersion(context, current?.version ?? 0);
    const version = (current?.version ?? 0) + 1;
    await context.db.rows(`
      INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES ($1,$2,$3::jsonb,$4,$5,now())
      ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value,version=excluded.version,updated_by=excluded.updated_by,updated_at=now()
    `, [a.branchId, VIDEO_KEY, JSON.stringify(next), version, a.userId]);
    await audit(context, "meeting.video_saved", "branch", a.branchId, { ...next });
    etag(context, version);
    return { ...next, version };
  });
}
/** Stops a little early, because apps report what they received and not what Cloudflare counted. */
function monthlyLimit(): number {
  const own = Number(process.env.FORGE_LIVE_MONTHLY_GB);
  return Number.isFinite(own) && own > 0 ? own * 1_000_000_000 : FREE_BYTES * 0.95;
}

// ---------- Input ----------

async function staffInput(context: Context, value: unknown): Promise<string[]> {
  if (!Array.isArray(value) || value.length > 10) invalid("Choose up to 10 co-hosts.");
  const ids = [...new Set(value.map((item) => string(item, "Co-host", 64)))];
  if (!ids.length) return ids;
  const found = await context.db.rows(`${collectorSql} AND u.id=ANY($2::text[])`, [identify(context).branchId, ids]);
  if (found.length !== ids.length) invalid("A chosen host is no longer an active staff member of this branch.");
  return ids;
}

/** Fills in what `body` leaves out from the meeting as it is. */
async function meetingInput(context: Context, body: Data, existing?: Meeting) {
  const pick = <K extends keyof Meeting>(key: K, parse: (value: unknown) => Meeting[K], fallback: Meeting[K]): Meeting[K] =>
    body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
  const keys = <T extends { key: string }>(list: readonly T[]) => list.map((item) => item.key) as T["key"][];
  const access = pick("access", (v) => choice(v, "access", keys(MEETING_ACCESS)), "invited");
  // An empty list is fine: "Meet now" starts first and invites from inside the room.
  const nobody = Array.isArray(body.targets) && !body.targets.length;
  let targets = access === "everyone" ? ["all"] : nobody ? [] : body.targets === undefined && existing ? existing.targets : await targetsInput(context, body.targets);
  if (access === "invited" && targets.includes("all")) invalid("Choose who to invite: batches, dance styles or students.");
  targets = [...targets].sort();
  const [hostId] = body.hostId === undefined && existing ? [existing.hostId] : await staffInput(context, [body.hostId ?? identify(context).userId]);
  const next = {
    title: body.title === undefined && existing ? existing.title : string(body.title, "Title", 120),
    details: pick("details", (v) => optional(v, "Details", 1000), null),
    format: pick("format", (v) => choice(v, "format", keys(MEETING_FORMATS)), "class"),
    access, targets, hostId: hostId!,
    staffIds: (body.staffIds === undefined && existing ? existing.staffIds : await staffInput(context, body.staffIds ?? [])).filter((key) => key !== hostId),
    quality: pick("quality", (v) => choice(v, "quality", keys(MEETING_QUALITY)), "standard"),
    startsAt: body.startsAt === undefined && existing ? existing.startsAt : new Date(instant(body.startsAt, "start time")),
    endsAt: body.endsAt === undefined && existing ? existing.endsAt : new Date(instant(body.endsAt, "end time")),
    remindMinutes: pick("remindMinutes", (v) => {
      const minutes = integer(v, "remindMinutes", 0, 1440);
      return (REMIND_CHOICES as readonly number[]).includes(minutes) ? minutes : invalid("Choose a reminder time from the list.");
    }, 15),
  };
  const length = +next.endsAt - +next.startsAt;
  if (length < 5 * 60_000 || length > 8 * HOUR) invalid("A live class lasts between 5 minutes and 8 hours.");
  if ((!existing || +next.startsAt !== +existing.startsAt) && +next.startsAt < Date.now() - 10 * 60_000) invalid("Choose a start time that has not passed.");
  if (+next.startsAt > Date.now() + 400 * 24 * HOUR) invalid("Choose a start time within the next year.");
  return next;
}

/** Queues one alert per device. `line` is SQL that makes its text from the meeting `m` and branch `b`. */
async function push(context: Context, meetingId: string, title: string, line: string, members: string[] | null = null): Promise<number> {
  const row = await context.db.one<{ n: number }>(`
    SELECT forge.queue_meeting_push(m.id,$2,${line},$3,$4::text[]) AS n FROM forge.meetings m JOIN forge.branches b ON b.id=m.branch_id WHERE m.id=$1
  `, [meetingId, title, identify(context).userId, members]);
  return row?.n ?? 0;
}
const WHEN = "forge.meeting_time_text(m.starts_at,b.time_zone)";
/** The first alerts leave now; the two-minute run sends the rest. */
async function sendNow(context: Context): Promise<void> {
  await sendAlerts(context).catch((error: unknown) => console.error("Live class alerts wait for the next run", { code: (error as { code?: unknown } | null)?.code ?? "unknown" }));
}

// ---------- Staff: the timetable ----------

async function list(context: Context) {
  queryKeys(context, ["view", "cursor"]);
  const past = choice(context.query.get("view") ?? "upcoming", "view", ["upcoming", "past"]) === "past";
  const filter = "meetings:past";
  const cursor = past ? decodeKeysetCursor<{ startsAt: string; id: string }>(context, filter) : null;
  const rows = past
    ? await context.db.rows<Meeting & { attended: number }>(`
      SELECT ${fields},(SELECT count(*)::int FROM forge.meeting_attendance x WHERE x.meeting_id=m.id AND x.member_id IS NOT NULL) AS attended
      FROM forge.meetings m WHERE ${mine} AND m.status IN ('ended','cancelled') AND ($4::timestamptz IS NULL OR (m.starts_at,m.id)<($4::timestamptz,$5::text))
      ORDER BY m.starts_at DESC,m.id DESC LIMIT ${PAGE + 1}`, [...scope(context), cursor?.startsAt ?? null, cursor?.id ?? null])
    : await context.db.rows<Meeting>(`
      SELECT ${fields} FROM forge.meetings m WHERE ${mine} AND m.status IN ('scheduled','live') ORDER BY m.starts_at,m.id LIMIT ${MAX_UPCOMING}`, scope(context));
  const page = past ? finalizeKeysetPage(rows, PAGE, context, filter, (row) => ({ startsAt: row.startsAt.toISOString(), id: row.id })) : { items: rows, nextCursor: null };
  const month = past ? null : await streaming(context);
  return {
    ...page,
    items: page.items.map((row) => ({ ...row, joinCode: joinCode(row.id) })),
    students: await studentNames(context, page.items.flatMap((row) => row.targets.filter((t) => t.startsWith("student:")).map((t) => t.slice(8)))),
    ...(month ? { ready: meetingsReady(), used: { bytes: month.bytes, limit: monthlyLimit() }, video: month.video } : {}),
  };
}

async function people(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  return { items: await context.db.rows(`${collectorSql} ORDER BY (u.id=$2) DESC,u.display_name,u.id LIMIT 200`, [a.branchId, a.userId]) };
}

async function get(context: Context) {
  queryKeys(context, []);
  const meeting = await find(context);
  const attendance = await context.db.rows(`
    SELECT name,member_id AS "memberId",joined_at AS "joinedAt",left_at AS "leftAt",seconds FROM forge.meeting_attendance WHERE meeting_id=$1 ORDER BY (member_id IS NULL) DESC,name LIMIT 500`, [meeting.id]);
  const missed = meeting.status !== "ended" || meeting.access === "everyone" ? [] : await context.db.rows(`
    SELECT mb.id,mb.first_name||' '||mb.last_name AS name FROM forge.members mb WHERE mb.branch_id=$2 AND mb.status='active' AND forge.targets_reach($3::text[],mb.id)
      AND NOT EXISTS (SELECT 1 FROM forge.meeting_attendance x WHERE x.meeting_id=$1 AND x.member_id=mb.id) ORDER BY 2,1 LIMIT 300`, [meeting.id, identify(context).branchId, meeting.targets]);
  etag(context, meeting.version);
  return { ...meeting, attendance, missed };
}

async function create(context: Context) {
  const a = identify(context);
  const body = await json(context, 32_768);
  const weeks = body.repeatWeeks === undefined ? 1 : integer(body.repeatWeeks, "repeatWeeks", 1, 12);
  const notify = body.notify === undefined ? true : bool(body.notify, "notify");
  const response = await idempotent(context, body, async () => {
    const next = await meetingInput(context, body);
    const open = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.meetings WHERE branch_id=$1 AND status IN ('scheduled','live')", [a.branchId]);
    if ((open?.n ?? 0) + weeks > MAX_UPCOMING) conflict(`Keep at most ${MAX_UPCOMING} live classes planned.`);
    const ids = Array.from({ length: weeks }, () => id("mtg"));
    // The same time of day every week on the branch's clock.
    await context.db.rows(`
      INSERT INTO forge.meetings (id,branch_id,title,details,format,access,targets,host_id,staff_ids,quality,starts_at,ends_at,remind_minutes,series_id,created_by)
      SELECT x.id,$2,$3,$4,$5,$6,$7,$8,$9,$10,(($11::timestamptz AT TIME ZONE b.time_zone)+(x.n-1)*interval '7 days') AT TIME ZONE b.time_zone,
        (($12::timestamptz AT TIME ZONE b.time_zone)+(x.n-1)*interval '7 days') AT TIME ZONE b.time_zone,$13,$14,$15
      FROM unnest($1::text[]) WITH ORDINALITY x(id,n) JOIN forge.branches b ON b.id=$2
    `, [ids, a.branchId, next.title, next.details, next.format, next.access, next.targets, next.hostId, next.staffIds, next.quality, next.startsAt, next.endsAt,
      next.remindMinutes, weeks > 1 ? ids[0] : null, a.userId]);
    // Someone who starts at once is about to send "has started" anyway.
    if (notify && +next.startsAt > Date.now() + 2 * 60_000) await push(context, ids[0]!, `You're invited: ${next.title}`, weeks > 1 ? `'Every week from '||${WHEN}` : WHEN);
    await audit(context, "meeting.created", "meeting", ids[0]!, { title: next.title, format: next.format, access: next.access, weeks });
    return { body: { ...next, id: ids[0], ids, status: "scheduled", version: 1 }, status: 201, location: `/meetings/${ids[0]}` };
  });
  if (notify && response.ok) await sendNow(context);
  return response;
}

async function update(context: Context) {
  const a = identify(context);
  const body = await json(context, 32_768);
  const notify = body.notify === undefined ? true : bool(body.notify, "notify");
  const result = await context.db.transaction(async () => {
    const existing = await find(context, true);
    matchVersion(context, existing.version);
    stillOpen(existing);
    const next = await meetingInput(context, body, existing);
    const moved = +next.startsAt !== +existing.startsAt;
    if (moved && existing.status === "live") conflict("This class is live now, so its start can't be moved.");
    await context.db.rows(`UPDATE forge.meetings SET title=$3,details=$4,format=$5,access=$6,targets=$7,host_id=$8,staff_ids=$9,quality=$10,starts_at=$11,ends_at=$12,remind_minutes=$13,
      reminder_sent_at=CASE WHEN $14::bool THEN NULL ELSE reminder_sent_at END,version=version+1 WHERE id=$1 AND branch_id=$2`,
    [existing.id, a.branchId, next.title, next.details, next.format, next.access, next.targets, next.hostId, next.staffIds, next.quality, next.startsAt, next.endsAt, next.remindMinutes, moved]);
    if (notify) {
      if (moved) await push(context, existing.id, `New time: ${next.title}`, WHEN);
      else if (next.targets.join() !== existing.targets.join()) {
        // Only those the old list did not reach.
        const added = await context.db.rows<{ id: string }>(`SELECT mb.id FROM forge.members mb WHERE mb.branch_id=$1 AND mb.status<>'anonymized'
          AND forge.targets_reach($2::text[],mb.id) AND NOT forge.targets_reach($3::text[],mb.id) LIMIT 1000`, [a.branchId, next.targets, existing.targets]);
        if (added.length) await push(context, existing.id, `You're invited: ${next.title}`, WHEN, added.map((row) => row.id));
      }
    }
    await audit(context, "meeting.updated", "meeting", existing.id, { title: next.title, moved });
    etag(context, existing.version + 1);
    return { ...existing, ...next, version: existing.version + 1 };
  });
  if (notify) await sendNow(context);
  return result;
}

async function cancel(context: Context) {
  const a = identify(context);
  const body = await json(context, 1_024);
  const series = body.series === undefined ? false : bool(body.series, "series");
  const count = await context.db.transaction(async () => {
    const meeting = await find(context, true);
    if (meeting.status === "live") conflict("This class is live now. End it from inside the class.", "meeting-live");
    stillOpen(meeting);
    const rows = await context.db.rows<{ id: string }>(`
      UPDATE forge.meetings SET status='cancelled',ended_at=now(),version=version+1 WHERE branch_id=$1 AND status='scheduled' AND (id=$2 OR ($3::bool AND series_id=$4 AND starts_at>=$5)) RETURNING id
    `, [a.branchId, meeting.id, series, meeting.seriesId, meeting.startsAt]);
    await push(context, meeting.id, `Cancelled: ${meeting.title}`, rows.length > 1 ? `'All classes from '||${WHEN}` : WHEN);
    await audit(context, "meeting.cancelled", "meeting", meeting.id, { title: meeting.title, count: rows.length });
    return rows.length;
  });
  await sendNow(context);
  return { cancelled: count };
}

/** Sends the reminder again, now. */
async function remind(context: Context) {
  const devices = await context.db.transaction(async () => {
    const meeting = await find(context, true);
    stillOpen(meeting);
    const waiting = await context.db.one("SELECT 1 FROM forge.push_outbox WHERE tag=left('live-'||$1,64) AND created_at>now()-interval '5 minutes' LIMIT 1", [meeting.id]);
    if (waiting) conflict("Alerts for this class are still going out. Try again in 5 minutes.", "alerts-waiting");
    const n = await push(context, meeting.id, `Reminder: ${meeting.title}`, `${WHEN}||'. Tap to join.'`);
    await audit(context, "meeting.reminded", "meeting", meeting.id, { devices: n });
    return n;
  });
  await sendNow(context);
  return { devices };
}

/** Invites more students, also while the class is running: whoever of them waits outside walks in. */
async function invite(context: Context) {
  const a = identify(context);
  const value = (await json(context, 16_384)).memberIds;
  if (!Array.isArray(value) || !value.length || value.length > MAX_GUESTS) invalid("Choose the students to invite.");
  const result = await context.db.transaction(async () => {
    const meeting = await find(context, true);
    stillOpen(meeting);
    const chosen = (await targetsInput(context, value.map((item) => `student:${string(item, "Student", 64)}`))).map((t) => t.slice(8));
    const fresh = await context.db.rows<{ id: string }>("SELECT x.id FROM unnest($1::text[]) x(id) WHERE NOT forge.targets_reach($2::text[],x.id)", [chosen, meeting.targets]);
    const targets = [...meeting.targets, ...fresh.map((row) => `student:${row.id}`)];
    if (targets.length > MAX_GUESTS) invalid(`Invite at most ${MAX_GUESTS} batches, styles and students. Choose a whole batch instead.`);
    if (fresh.length) {
      await context.db.rows("UPDATE forge.meetings SET targets=$3,version=version+1 WHERE id=$1 AND branch_id=$2", [meeting.id, a.branchId, targets]);
      await audit(context, "meeting.students_invited", "meeting", meeting.id, { memberIds: fresh.map((row) => row.id) });
    }
    // Those who were invited before get the call again.
    await push(context, meeting.id, meeting.status === "live" ? `Join now: ${meeting.title}` : `You're invited: ${meeting.title}`,
      meeting.status === "live" ? "'The class is live. Tap to join.'" : WHEN, chosen);
    return { live: meeting.status === "live", id: meeting.id, chosen, added: fresh.length, targets, version: meeting.version + (fresh.length ? 1 : 0) };
  });
  if (result.live) await admitToRoom(a.branchId, result.id, result.chosen);
  await sendNow(context);
  etag(context, result.version);
  return { added: result.added, targets: result.targets, version: result.version };
}

// ---------- Opening the door ----------

function roomsReady(): void {
  const ready = meetingsReady();
  if (ready === "server") conflict("Live classes work on the live academy site only.", "live-unavailable");
  if (ready === "keys") conflict("Live video is not set up yet. Add the Cloudflare Realtime keys first.", "live-not-configured");
}

/** The secret part of a class's share link. Anyone who has it may ask to come in. */
const joinCode = (meetingId: string) => signature(`forge:meeting-link:v1.${meetingId}`).slice(0, 24);

type Seat = { member: string | null; name: string; full: string; host: boolean; record: boolean; direct: boolean; guest?: boolean };
async function ticketFor(context: Context, meeting: Meeting, at: { branch: string; user: string }, who: Seat): Promise<MeetingTicket> {
  const { bytes, video } = await streaming(context, at.branch);
  const budget = monthlyLimit() - bytes;
  if (budget <= 0) conflict("This month's free video allowance is used up. Live classes work again on the 1st.", "live-limit-reached");
  const { title, format, quality } = meeting;
  return {
    ticket: signMeetingTicket({ ...at, meeting: meeting.id, ...who, title, format, quality, budget, options: videoOptions(video) }),
    meeting: { id: meeting.id, title, format, quality, startsAt: meeting.startsAt.toISOString(), endsAt: meeting.endsAt.toISOString() },
    host: who.host, record: who.record, ...(who.host ? { joinCode: joinCode(meeting.id) } : {}),
  };
}

/** Staff come in as hosts. The first of them starts the class and tells the students. */
async function hostTicket(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const meeting = await find(context);
  stillOpen(meeting);
  roomsReady();
  const ticket = await ticketFor(context, meeting, { branch: a.branchId, user: a.userId }, { member: null, name: a.displayName, full: a.displayName, host: true, record: can(a, "live.record"), direct: true });
  if (meeting.status === "scheduled") {
    const started = await context.db.transaction(async () => {
      const row = await context.db.one("UPDATE forge.meetings SET status='live',started_at=now() WHERE id=$1 AND branch_id=$2 AND status='scheduled' RETURNING id", [meeting.id, a.branchId]);
      if (!row) return false;
      await push(context, meeting.id, `${meeting.title} has started`, "'Tap to join the live class.'");
      await audit(context, "meeting.started", "meeting", meeting.id, { title: meeting.title });
      return true;
    });
    if (started) await sendNow(context);
  }
  return ticket;
}

/** Saves who was there and how much was streamed, then lets the room forget it. */
async function finish(context: Context, branchId: string, meetingId: string, reason: string): Promise<RoomReport | null> {
  const report = await endRoom(branchId, meetingId, reason);
  await context.db.transaction(async () => {
    const people = (report?.people ?? []).map((p) => ({ ...p, first: new Date(p.first), last: new Date(p.last) }));
    if (people.length) {
      await context.db.rows(`
        INSERT INTO forge.meeting_attendance (meeting_id,user_id,branch_id,member_id,name,joined_at,left_at,seconds)
        SELECT $1,p."user",$2,mb.id,left(p.name,250),p.first,p.last,p.seconds FROM jsonb_to_recordset($3::jsonb) p("user" text,member text,name text,first timestamptz,last timestamptz,seconds int)
        LEFT JOIN forge.members mb ON mb.id=p.member AND mb.branch_id=$2 AND mb.status<>'anonymized' WHERE p.member IS NULL OR mb.id IS NOT NULL
        ON CONFLICT (meeting_id,user_id) DO UPDATE SET left_at=excluded.left_at,seconds=excluded.seconds
      `, [meetingId, branchId, JSON.stringify(people)]);
    }
    await context.db.rows("UPDATE forge.meetings SET status='ended',ended_at=now(),bytes_used=greatest(bytes_used,$3),version=version+1 WHERE id=$1 AND branch_id=$2 AND status='live'",
      [meetingId, branchId, Math.round(report?.bytes ?? 0)]);
  });
  await forgetRoom(branchId, meetingId);
  return report;
}

async function end(context: Context) {
  const a = identify(context);
  const meeting = await find(context);
  if (meeting.status !== "live") conflict("This live class is not running.", "meeting-over");
  const report = await finish(context, a.branchId, meeting.id, "The host ended the class.");
  await audit(context, "meeting.ended", "meeting", meeting.id, { people: report?.people.length ?? 0 });
  return { ended: true, people: report?.people.length ?? 0 };
}

/** Part of the two-minute run: queues reminders and closes classes that everyone forgot to end. */
export async function runMeetings(context: Context): Promise<{ reminders: number; closed: number }> {
  const made = await context.db.one<{ n: number }>("SELECT forge.run_meeting_reminders() AS n");
  const stale = await context.db.rows<{ id: string; branchId: string; late: boolean }>(`
    SELECT id,branch_id AS "branchId",ends_at<now()-interval '4 hours' AS late FROM forge.meetings WHERE status='live' AND ends_at<now()-interval '15 minutes' ORDER BY ends_at LIMIT 5`);
  let closed = 0;
  for (const meeting of stale) {
    const room = await roomStatus(meeting.branchId, meeting.id);
    // Students alone in a room would go on using the month's allowance.
    if (room?.hosts && !meeting.late) continue;
    await finish(context, meeting.branchId, meeting.id, "This class is over.");
    closed += 1;
  }
  return { reminders: made?.n ?? 0, closed };
}

// ---------- Student side ----------

type StudentMeeting = Meeting & { invited: boolean; hostName: string };
async function findForStudent(context: Context): Promise<{ meeting: StudentMeeting; memberId: string; branchId: string }> {
  const { branchId, memberId } = student(context);
  const meeting = await context.db.one<StudentMeeting>(`SELECT ${fields},(m.access='everyone' OR forge.targets_reach(m.targets,$3)) AS invited FROM forge.meetings m WHERE m.id=$1 AND m.branch_id=$2`,
    [context.params.id, branchId, memberId]);
  if (!meeting) missing("This live class does not exist, or it belongs to another branch.");
  return { meeting, branchId, memberId };
}

/** Lets the app show a class that was opened from a link and is not in the student's own list. */
async function look(context: Context) {
  queryKeys(context, []);
  const { meeting: m } = await findForStudent(context);
  return { id: m.id, title: m.title, details: m.invited ? m.details : null, format: m.format, startsAt: m.startsAt, endsAt: m.endsAt, status: m.status, host: m.hostName, invited: m.invited };
}

async function studentTicket(context: Context) {
  queryKeys(context, []);
  const { meeting, branchId, memberId } = await findForStudent(context);
  stillOpen(meeting);
  roomsReady();
  notEarly(meeting);
  const row = await context.db.one<{ first: string; last: string }>(
    "SELECT first_name AS first,last_name AS last FROM forge.members WHERE id=$1 AND branch_id=$2 AND status<>'anonymized'", [memberId, branchId]);
  if (!row) forbidden("Student not found.");
  return ticketFor(context, meeting, { branch: branchId, user: identify(context).userId }, {
    // Students see each other by first name and initial; staff see the full name.
    member: memberId, full: `${row.first} ${row.last}`.trim(), name: row.last ? `${row.first} ${row.last[0]}.` : row.first,
    host: false, record: false, direct: meeting.invited,
  });
}

function notEarly(meeting: Meeting): void {
  if (meeting.status === "scheduled" && +meeting.startsAt > Date.now() + EARLY_MINUTES * 60_000) {
    throw new Problem(409, "meeting-early", `This class opens ${EARLY_MINUTES} minutes before it starts.`);
  }
}

// ---------- Someone with the share link, signed in or not ----------

async function findByLink(context: Context, body: Data): Promise<Meeting & { hostName: string; timeZone: string }> {
  const gone = "This link does not work. Ask the academy for a new one.";
  if (!safeEqual(string(body.code, "Link", 64), joinCode(context.params.id!))) missing(gone);
  const meeting = await context.db.one<Meeting & { hostName: string; timeZone: string }>(
    `SELECT ${fields},m.branch_id AS "branchId",b.time_zone AS "timeZone" FROM forge.meetings m JOIN forge.branches b ON b.id=m.branch_id WHERE m.id=$1`, [context.params.id]);
  if (!meeting) missing(gone);
  return meeting;
}

/** What the link's page shows before asking for a name. */
async function guestLook(context: Context) {
  queryKeys(context, []);
  const m = await findByLink(context, await json(context, 1_024));
  return { id: m.id, title: m.title, startsAt: m.startsAt, endsAt: m.endsAt, status: m.status, host: m.hostName, timeZone: m.timeZone };
}

/** A guest always waits for a host, unless a host has opened the room to anyone with the link. */
async function guestTicket(context: Context) {
  queryKeys(context, []);
  const body = await json(context, 1_024);
  const meeting = await findByLink(context, body);
  stillOpen(meeting);
  roomsReady();
  notEarly(meeting);
  const name = string(body.name, "Your name", 40).replace(/[\p{C}\s]+/gu, " ").trim();
  if (!name) invalid("Type your name.");
  // The same browser stays the same person, so someone a host removed cannot walk back in.
  const key = string(body.key, "key", 64);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) invalid("Reload the page and try again.");
  const shown = `${name} (guest)`;
  return ticketFor(context, meeting, { branch: meeting.branchId, user: `guest:${hash(`${meeting.id}:${key}`).slice(0, 32)}` },
    { member: null, name: shown, full: shown, host: false, record: false, direct: false, guest: true });
}

/** The student's live classes for GET /app/sync. $1 branch, $2 student; needs `aim`. */
export const meetingSyncSql = `coalesce((SELECT jsonb_agg(t ORDER BY t."startsAt",t.id) FROM (
        SELECT m.id,m.title,m.details,m.format,m.starts_at AS "startsAt",m.ends_at AS "endsAt",m.remind_minutes AS "remindMinutes",m.status,m.created_at AS "createdAt",CASE m.status WHEN 'cancelled' THEN m.ended_at END AS "cancelledAt",u.display_name AS host
        FROM forge.meetings m LEFT JOIN forge.users u ON u.id=m.host_id
        WHERE m.branch_id=$1 AND m.targets && (SELECT t FROM aim) AND m.starts_at<now()+interval '60 days'
          AND CASE m.status WHEN 'live' THEN true WHEN 'ended' THEN false ELSE m.ends_at>now() END
        ORDER BY m.starts_at,m.id LIMIT 40) t),'[]')`;

export const meetingRoutes: Route[] = [
  { method: "GET", path: "/meetings", access: staff, handler: list },
  { method: "POST", path: "/meetings", access: desk, handler: create },
  { method: "PUT", path: "/meetings/video", access: desk, handler: saveVideo },
  { method: "GET", path: "/meetings/people", access: desk, handler: people },
  { method: "GET", path: "/meetings/{id}", access: staff, handler: get },
  { method: "PATCH", path: "/meetings/{id}", access: desk, handler: update },
  { method: "POST", path: "/meetings/{id}/cancel", access: desk, handler: cancel },
  { method: "POST", path: "/meetings/{id}/remind", access: desk, handler: remind },
  { method: "POST", path: "/meetings/{id}/invites", access: desk, handler: invite },
  { method: "POST", path: "/meetings/{id}/ticket", access: staff, handler: hostTicket },
  { method: "POST", path: "/meetings/{id}/end", access: staff, handler: end },
  { method: "POST", path: "/guest/live/{id}", access: "public", handler: guestLook },
  { method: "POST", path: "/guest/live/{id}/ticket", access: "public", handler: guestTicket },
  { method: "GET", path: "/app/live/{id}", access: ["member"], handler: look },
  { method: "POST", path: "/app/live/{id}/ticket", access: ["member"], handler: studentTicket },
];
