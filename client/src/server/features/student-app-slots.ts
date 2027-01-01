import "server-only";
import { management } from "../domain/access";
import { choice, day, instant, integer, json, optional, queryKeys, string } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { branch } from "./branches";
import { aimSql, student, studentNames, targetsInput } from "./student-app-shared";

/*
 * Slot booking: staff open weekly times with a number of places, students pick
 * one. And leave: students ask, staff answer. Free places are asked for only
 * when a student opens a slot, so they are never part of the app's sync.
 */

type Slot = {
  id: string; name: string; details: string | null; instructor: string | null; room: string | null; weekdays: number[]; startTime: string; endTime: string;
  slotMinutes: number; places: number; daysAhead: number; cancelHours: number; maxActive: number; closedDays: string[]; targets: string[]; status: string; version: number;
};
const slotFields = `s.id,s.name,s.details,s.instructor,s.room,s.weekdays,to_char(s.start_time,'HH24:MI') AS "startTime",to_char(s.end_time,'HH24:MI') AS "endTime",
  s.slot_minutes AS "slotMinutes",s.places,s.days_ahead AS "daysAhead",s.cancel_hours AS "cancelHours",s.max_active AS "maxActive",s.closed_days::text[] AS "closedDays"`;
const MAX_SLOTS = 40;

function clock(value: unknown, field: string): string {
  const text = string(value, field, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) invalid(`${field} must be a time such as 17:30.`);
  return text;
}
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

async function writeSlot(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 32_768);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Slot>(`SELECT ${slotFields},s.targets,s.status,s.version FROM forge.app_slots s WHERE s.id=$1 AND s.branch_id=$2 FOR UPDATE`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Slot not found.");
    if (existing) matchVersion(context, existing.version);
    else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.app_slots WHERE branch_id=$1", [a.branchId]);
      if ((count?.n ?? 0) >= MAX_SLOTS) conflict(`Keep at most ${MAX_SLOTS} kinds of slot. Delete old ones first.`);
    }
    const pick = <T,>(key: keyof Slot, parse: (value: unknown) => T): T => (body[key] === undefined && existing ? existing[key] as T : parse(body[key]));
    const list = <T,>(value: unknown, field: string, max: number, parse: (item: unknown) => T): T[] => {
      if (!Array.isArray(value) || value.length > max) invalid(`${field} must be a list of at most ${max}.`);
      return [...new Set(value.map(parse))].sort();
    };
    const next = {
      name: pick("name", (v) => string(v, "Name", 80)),
      details: pick("details", (v) => optional(v, "Details", 500)),
      instructor: pick("instructor", (v) => optional(v, "Instructor", 120)),
      room: pick("room", (v) => optional(v, "Room", 120)),
      weekdays: pick("weekdays", (v) => list(v, "Days", 7, (item) => integer(item, "Day", 1, 7))),
      startTime: pick("startTime", (v) => clock(v, "First slot")),
      endTime: pick("endTime", (v) => clock(v, "Closing time")),
      slotMinutes: pick("slotMinutes", (v) => integer(v, "Minutes per slot", 10, 480)),
      places: pick("places", (v) => integer(v, "Places", 1, 200)),
      daysAhead: pick("daysAhead", (v) => integer(v, "Days ahead", 1, 60)),
      cancelHours: pick("cancelHours", (v) => integer(v, "Cancel hours", 0, 168)),
      maxActive: pick("maxActive", (v) => integer(v, "Bookings per student", 1, 30)),
      closedDays: pick("closedDays", (v) => list(v, "Closed days", 100, (item) => day(item, "Closed day"))),
      status: pick("status", (v) => choice(v, "status", ["active", "paused"]) as string),
    };
    if (!next.weekdays.length) invalid("Choose at least one day of the week.");
    if (minutes(next.endTime) - minutes(next.startTime) < next.slotMinutes) invalid("The closing time must leave room for at least one slot.");
    const targets = body.targets === undefined && existing ? existing.targets : await targetsInput(context, body.targets);
    const slotId = existing?.id ?? id("slt");
    const columns = {
      name: next.name, details: next.details, instructor: next.instructor, room: next.room, weekdays: next.weekdays, start_time: next.startTime, end_time: next.endTime,
      slot_minutes: next.slotMinutes, places: next.places, days_ahead: next.daysAhead, cancel_hours: next.cancelHours, max_active: next.maxActive,
      closed_days: next.closedDays, targets, status: next.status,
    };
    if (existing) {
      const names = Object.keys(columns);
      await context.db.rows(`UPDATE forge.app_slots SET ${names.map((name, i) => `${name}=$${i + 3}`).join(",")},version=version+1,updated_at=now() WHERE id=$1 AND branch_id=$2`,
        [slotId, a.branchId, ...Object.values(columns)]);
    } else await insert(context.db, "app_slots", { id: slotId, branch_id: a.branchId, ...columns, version: 1, created_by: a.userId });
    await audit(context, `app_slot.${existing ? "updated" : "created"}`, "app_slot", slotId, { name: next.name, status: next.status });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    const result = { id: slotId, ...next, targets, version };
    return existing ? result : created(context, "/app/slots", result);
  });
}

async function listSlots(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows<Slot>(`
    SELECT ${slotFields},s.targets,s.status,s.version,(SELECT count(*)::int FROM forge.app_slot_bookings b WHERE b.slot_id=s.id AND b.status='booked' AND b.starts_at>now()) AS "upcoming"
    FROM forge.app_slots s WHERE s.branch_id=$1 ORDER BY s.name,s.id LIMIT ${MAX_SLOTS}
  `, [identify(context).branchId]);
  return { items, students: await studentNames(context, items.flatMap((s) => s.targets.filter((t) => t.startsWith("student:")).map((t) => t.slice(8)))) };
}

async function deleteSlot(context: Context) {
  const a = identify(context);
  return context.db.transaction(async () => {
    const slot = await context.db.one<{ name: string; upcoming: number }>(`
      SELECT s.name,(SELECT count(*)::int FROM forge.app_slot_bookings b WHERE b.slot_id=s.id AND b.status='booked' AND b.starts_at>now()) AS upcoming
      FROM forge.app_slots s WHERE s.id=$1 AND s.branch_id=$2 FOR UPDATE OF s
    `, [context.params.id, a.branchId]);
    if (!slot) missing("Slot not found.");
    if (slot.upcoming) conflict("Students have booked this slot. Pause it, or cancel their bookings first.", "slot-has-bookings");
    await context.db.rows("DELETE FROM forge.app_slots WHERE id=$1 AND branch_id=$2", [context.params.id, a.branchId]);
    await audit(context, "app_slot.deleted", "app_slot", context.params.id ?? "", { name: slot.name });
    return { deleted: true };
  });
}

// ---------- Bookings ----------

/** How many places are taken at each upcoming time. Never says who took them. */
async function takenPlaces(context: Context) {
  queryKeys(context, []);
  const { branchId, memberId } = student(context);
  const items = await context.db.rows(`
    WITH ${aimSql}
    SELECT b.starts_at AS "startsAt",count(*)::int AS taken FROM forge.app_slots s JOIN forge.app_slot_bookings b ON b.slot_id=s.id
    WHERE s.id=$3 AND s.branch_id=$1 AND s.status='active' AND s.targets && (SELECT t FROM aim) AND b.status='booked' AND b.starts_at>now()
    GROUP BY b.starts_at ORDER BY b.starts_at LIMIT 2000
  `, [branchId, memberId, context.params.id]);
  return { items };
}

type BookingCheck = { name: string; slotMinutes: number; places: number; maxActive: number; valid: boolean };

/** Books one place. The slot row is locked, so two students can never take the last place together. */
async function book(context: Context) {
  const { branchId, memberId } = student(context);
  const startsAt = instant((await json(context, 1_024)).startsAt, "startsAt");
  const { timeZone } = await branch(context);
  return context.db.transaction(async () => {
    const slot = await context.db.one<BookingCheck>(`
      WITH ${aimSql}, wanted AS (SELECT $4::timestamptz AT TIME ZONE $5 AS at,(now() AT TIME ZONE $5)::date AS today)
      SELECT s.name,s.slot_minutes AS "slotMinutes",s.places,s.max_active AS "maxActive",
        $4::timestamptz>now() AND w.at::date<=w.today+s.days_ahead AND extract(isodow FROM w.at)::int=ANY(s.weekdays) AND NOT w.at::date=ANY(s.closed_days)
        AND w.at::time>=s.start_time AND mod(extract(epoch FROM w.at::time-s.start_time)::int,s.slot_minutes*60)=0
        AND extract(epoch FROM s.end_time-w.at::time)>=s.slot_minutes*60 AS valid
      FROM forge.app_slots s CROSS JOIN wanted w WHERE s.id=$3 AND s.branch_id=$1 AND s.status='active' AND s.targets && (SELECT t FROM aim) FOR UPDATE OF s
    `, [branchId, memberId, context.params.id, startsAt, timeZone]);
    if (!slot) missing("This slot is no longer offered.");
    if (!slot.valid) conflict("This time can't be booked any more. Choose another.", "slot-time-closed");
    const endsAt = new Date(Date.parse(startsAt) + slot.slotMinutes * 60_000);
    // Two phones, two different slots: the student's own row keeps those bookings in line too.
    await context.db.one("SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=$2 FOR UPDATE", [memberId, branchId]);
    const state = await context.db.one<{ taken: number; active: number; clash: string | null; mine: string | null }>(`
      SELECT (SELECT count(*)::int FROM forge.app_slot_bookings WHERE slot_id=$1 AND starts_at=$3 AND status='booked') AS taken,
        (SELECT count(*)::int FROM forge.app_slot_bookings WHERE slot_id=$1 AND member_id=$2 AND status='booked' AND starts_at>now()) AS active,
        (SELECT id FROM forge.app_slot_bookings WHERE slot_id=$1 AND member_id=$2 AND status='booked' AND starts_at=$3) AS mine,
        (SELECT s.name FROM forge.app_slot_bookings b JOIN forge.app_slots s ON s.id=b.slot_id WHERE b.member_id=$2 AND b.status='booked' AND b.starts_at<$4 AND b.ends_at>$3 LIMIT 1) AS clash
    `, [context.params.id, memberId, startsAt, endsAt]);
    // A repeated tap or a retry after a lost connection finds its own booking.
    if (state?.mine) return { id: state.mine, startsAt, endsAt };
    if (state?.clash) conflict(`You already have ${state.clash} at that time.`, "slot-clash");
    if ((state?.active ?? 0) >= slot.maxActive) conflict(`You can hold ${slot.maxActive} upcoming ${slot.maxActive === 1 ? "booking" : "bookings"} here. Cancel one to choose another time.`, "slot-limit");
    if ((state?.taken ?? 0) >= slot.places) conflict("This time just filled up. Choose another.", "slot-full");
    const bookingId = id("sbk");
    await insert(context.db, "app_slot_bookings", { id: bookingId, slot_id: context.params.id, branch_id: branchId, member_id: memberId, starts_at: startsAt, ends_at: endsAt, status: "booked" });
    await audit(context, "app_slot.booked", "app_slot_booking", bookingId, { slotId: context.params.id, startsAt });
    return created(context, "/app/sync", { id: bookingId, startsAt, endsAt });
  });
}

async function cancelBooking(context: Context) {
  const a = identify(context);
  const own = a.role === "member" ? student(context).memberId : null;
  return context.db.transaction(async () => {
    const booking = await context.db.one<{ status: string; past: boolean; late: boolean; cancelHours: number }>(`
      SELECT b.status,b.starts_at<=now() AS past,b.starts_at<=now()+make_interval(hours=>s.cancel_hours) AS late,s.cancel_hours AS "cancelHours"
      FROM forge.app_slot_bookings b JOIN forge.app_slots s ON s.id=b.slot_id WHERE b.id=$1 AND b.branch_id=$2 AND ($3::text IS NULL OR b.member_id=$3) FOR UPDATE OF b
    `, [context.params.id, a.branchId, own]);
    if (!booking) missing("Booking not found.");
    if (booking.status === "cancelled") return { id: context.params.id, status: "cancelled" };
    if (booking.past) conflict("This booking has already started.");
    if (own && booking.late) conflict(`Bookings can be cancelled up to ${booking.cancelHours} hours before. Call the academy instead.`, "too-late-to-cancel");
    await context.db.rows("UPDATE forge.app_slot_bookings SET status='cancelled',cancelled_by=$2,updated_at=now() WHERE id=$1", [context.params.id, own ? "student" : "staff"]);
    await audit(context, "app_slot.booking_cancelled", "app_slot_booking", context.params.id ?? "", {});
    return { id: context.params.id, status: "cancelled" };
  });
}

/** Upcoming bookings for the staff page, soonest first. */
async function listBookings(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows(`
    SELECT b.id,b.slot_id AS "slotId",s.name,b.starts_at AS "startsAt",b.ends_at AS "endsAt",m.id AS "memberId",m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "memberName"
    FROM forge.app_slot_bookings b JOIN forge.app_slots s ON s.id=b.slot_id JOIN forge.members m ON m.id=b.member_id
    WHERE b.branch_id=$1 AND b.status='booked' AND b.ends_at>now() ORDER BY b.starts_at,s.name,m.first_name LIMIT 500
  `, [identify(context).branchId]);
  return { items };
}

// ---------- Leave ----------

const MAX_PENDING_LEAVE = 5;

async function askLeave(context: Context) {
  const { branchId, memberId } = student(context);
  const body = await json(context, 4_096);
  const fromDate = day(body.fromDate, "First day");
  const toDate = day(body.toDate, "Last day");
  const reason = string(body.reason, "Reason", 500);
  const today = gymDay((await branch(context)).timeZone);
  if (toDate < fromDate) invalid("The last day can't be before the first.");
  if (toDate < today) invalid("Choose dates from today on.");
  if (Date.parse(toDate) - Date.parse(fromDate) > 180 * 86_400_000) invalid("Leave can be up to 180 days. Talk to the academy about longer breaks.");
  return context.db.transaction(async () => {
    if (!await context.db.one("SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=$2 AND status<>'anonymized' FOR UPDATE", [memberId, branchId])) missing("Student not found.");
    const open = await context.db.one<{ pending: number; clash: boolean }>(`
      SELECT count(*) FILTER (WHERE status='pending')::int AS pending,coalesce(bool_or(from_date<=$4 AND to_date>=$3),false) AS clash
      FROM forge.app_leave_requests WHERE member_id=$1 AND branch_id=$2 AND status IN ('pending','approved')
    `, [memberId, branchId, fromDate, toDate]);
    if (open?.clash) conflict("You already asked for leave on some of these days.", "leave-overlap");
    if ((open?.pending ?? 0) >= MAX_PENDING_LEAVE) conflict("Wait for an answer to your earlier requests first.", "leave-limit");
    const leaveId = id("lve");
    await insert(context.db, "app_leave_requests", { id: leaveId, branch_id: branchId, member_id: memberId, from_date: fromDate, to_date: toDate, reason, status: "pending", version: 1 });
    await audit(context, "app_leave.requested", "app_leave_request", leaveId, { fromDate, toDate });
    return created(context, "/app/sync", { id: leaveId, status: "pending" });
  });
}

async function cancelLeave(context: Context) {
  const { branchId, memberId } = student(context);
  const today = gymDay((await branch(context)).timeZone);
  return context.db.transaction(async () => {
    const row = await context.db.one<{ id: string }>(`
      UPDATE forge.app_leave_requests SET status='cancelled',version=version+1
      WHERE id=$1 AND branch_id=$2 AND member_id=$3 AND (status='pending' OR (status='approved' AND from_date>$4::date)) RETURNING id
    `, [context.params.id, branchId, memberId, today]);
    if (!row) conflict("This request can't be cancelled any more. Talk to the academy.");
    await audit(context, "app_leave.cancelled", "app_leave_request", row.id);
    return { id: row.id, status: "cancelled" };
  });
}

const leaveFields = `l.id,l.from_date::text AS "fromDate",l.to_date::text AS "toDate",l.reason,l.status,l.staff_note AS "staffNote",l.decided_at AS "decidedAt"`;

async function listLeave(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows(`
    SELECT ${leaveFields},l.version,l.created_at AS "createdAt",m.id AS "memberId",m.member_code AS "memberCode",m.first_name||' '||m.last_name AS "memberName"
    FROM forge.app_leave_requests l JOIN forge.members m ON m.id=l.member_id
    WHERE l.branch_id=$1 AND l.status<>'cancelled' AND (l.status='pending' OR l.to_date>current_date-90) ORDER BY (l.status='pending') DESC,l.from_date DESC,l.id LIMIT 300
  `, [identify(context).branchId]);
  return { items };
}

async function answerLeave(context: Context) {
  const a = identify(context);
  const body = await json(context, 4_096);
  const status = choice(body.status, "status", ["approved", "declined"]);
  const staffNote = optional(body.staffNote, "Note", 300);
  return context.db.transaction(async () => {
    const row = await context.db.one<{ status: string; version: number }>("SELECT status,version FROM forge.app_leave_requests WHERE id=$1 AND branch_id=$2 FOR UPDATE", [context.params.id, a.branchId]);
    if (!row) missing("Leave request not found.");
    matchVersion(context, row.version);
    if (row.status === "cancelled") conflict("The student cancelled this request.");
    await context.db.rows("UPDATE forge.app_leave_requests SET status=$2,staff_note=$3,decided_by=$4,decided_at=now(),version=version+1 WHERE id=$1", [context.params.id, status, staffNote, a.userId]);
    await audit(context, `app_leave.${status}`, "app_leave_request", context.params.id ?? "", {});
    etag(context, row.version + 1);
    return { id: context.params.id, status, staffNote, version: row.version + 1 };
  });
}

// ---------- Parts of the app's sync. $1 branch, $2 student; slots need `aim`. ----------

export const slotSyncSql = `coalesce((SELECT jsonb_agg(t ORDER BY t.name,t.id) FROM (
        SELECT ${slotFields} FROM forge.app_slots s WHERE s.branch_id=$1 AND s.status='active' AND s.targets && (SELECT t FROM aim)) t),'[]')`;
/** A booking staff cancelled stays listed until its time has passed, so the student finds out. */
export const bookingSyncSql = `coalesce((SELECT jsonb_agg(t ORDER BY t."startsAt",t.id) FROM (
        SELECT b.id,b.slot_id AS "slotId",s.name,s.room,s.instructor,b.starts_at AS "startsAt",b.ends_at AS "endsAt",b.status,s.cancel_hours AS "cancelHours",b.updated_at AS "updatedAt"
        FROM forge.app_slot_bookings b JOIN forge.app_slots s ON s.id=b.slot_id
        WHERE b.branch_id=$1 AND b.member_id=$2 AND b.ends_at>now() AND (b.status='booked' OR b.cancelled_by='staff') ORDER BY b.starts_at,b.id LIMIT 60) t),'[]')`;
export const leaveSyncSql = `coalesce((SELECT jsonb_agg(t ORDER BY t."fromDate" DESC,t.id) FROM (
        SELECT ${leaveFields} FROM forge.app_leave_requests l WHERE l.branch_id=$1 AND l.member_id=$2 ORDER BY l.from_date DESC,l.id LIMIT 20) t),'[]')`;

export const studentAppSlotRoutes: Route[] = [
  { method: "GET", path: "/app/slots", access: management, handler: listSlots },
  { method: "POST", path: "/app/slots", access: management, handler: (context) => writeSlot(context, false) },
  { method: "PATCH", path: "/app/slots/{id}", access: management, handler: (context) => writeSlot(context, true) },
  { method: "DELETE", path: "/app/slots/{id}", access: management, handler: deleteSlot },
  { method: "GET", path: "/app/slots/{id}/taken", access: ["member"], handler: takenPlaces },
  { method: "POST", path: "/app/slots/{id}/bookings", access: ["member"], handler: book },
  { method: "GET", path: "/app/bookings", access: management, handler: listBookings },
  { method: "POST", path: "/app/bookings/{id}/cancel", access: [...management, "member"], handler: cancelBooking },
  { method: "GET", path: "/app/leave", access: management, handler: listLeave },
  { method: "POST", path: "/app/leave", access: ["member"], handler: askLeave },
  { method: "PATCH", path: "/app/leave/{id}", access: management, handler: answerLeave },
  { method: "POST", path: "/app/leave/{id}/cancel", access: ["member"], handler: cancelLeave },
];
