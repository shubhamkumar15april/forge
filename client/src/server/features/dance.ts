import "server-only";
import { desk, management, staff } from "../domain/access";
import { addDays, gymDay } from "../domain/dates";
import { boolean as bool, choice, day, integer, json, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { branch } from "./branches";
import { member } from "./members";
import { joinChats, leaveChat } from "./chat";
import { can } from "../../lib/access/permissions";
import { refreshRooms, removeFromRoom } from "../platform/chat-rooms";

/*
 * Phase 0 dance data: styles, levels, recurring weekly batches and guardians.
 * Reads are small, branch-filtered and indexed; lists are bounded (a branch has
 * tens of styles and batches, not thousands), so they are not paginated.
 */

const HEX = /^#[0-9A-F]{6}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function color(value: unknown): string | null {
  if (value == null || value === "") return null;
  const hex = string(value, "color", 7).toUpperCase();
  if (!HEX.test(hex)) invalid("color must be hex like #C81E5A.");
  return hex;
}

// ---------- Styles and levels ----------

type Style = { id: string; name: string; description: string | null; color: string | null; active: boolean; version: number };
type Level = { id: string; name: string; sortOrder: number; active: boolean; version: number };

async function listStyles(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows<Style>(`
    SELECT id,name,description,color,active,version FROM forge.dance_styles
    WHERE branch_id=$1 ORDER BY active DESC, name LIMIT 200
  `, [identify(context).branchId]);
  return { items };
}

async function writeStyle(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Style>(
      "SELECT id,name,description,color,active,version FROM forge.dance_styles WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    ) : undefined;
    if (isUpdate && !existing) missing("Dance style not found.");
    if (existing) matchVersion(context, existing.version);
    const next = {
      name: body.name == null && existing ? existing.name : string(body.name, "name", 80).trim(),
      description: body.description === undefined ? existing?.description ?? null : optional(body.description, "description", 500),
      color: body.color === undefined ? existing?.color ?? null : color(body.color),
      active: body.active == null ? existing?.active ?? true : bool(body.active, "active"),
    };
    if (!next.name) invalid("name is required.");
    if (await context.db.one("SELECT 1 FROM forge.dance_styles WHERE branch_id=$1 AND lower(name)=lower($2) AND id<>$3",
      [a.branchId, next.name, existing?.id ?? ""])) conflict("A style with this name already exists.");
    const styleId = existing?.id ?? id("sty");
    if (existing) {
      await context.db.rows("UPDATE forge.dance_styles SET name=$2,description=$3,color=$4,active=$5,version=version+1 WHERE id=$1",
        [styleId, next.name, next.description, next.color, next.active]);
    } else {
      await insert(context.db, "dance_styles", { id: styleId, branch_id: a.branchId, ...next, version: 1, created_at: new Date() });
    }
    const version = (existing?.version ?? 0) + 1;
    await audit(context, isUpdate ? "dance_style.updated" : "dance_style.created", "dance_style", styleId, { name: next.name });
    etag(context, version);
    const result = { id: styleId, ...next, version };
    return isUpdate ? result : created(context, `/dance-styles/${styleId}`, result);
  });
}

async function listLevels(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows<Level>(`
    SELECT id,name,sort_order AS "sortOrder",active,version FROM forge.dance_levels
    WHERE branch_id=$1 ORDER BY sort_order, name LIMIT 100
  `, [identify(context).branchId]);
  return { items };
}

async function writeLevel(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Level>(
      `SELECT id,name,sort_order AS "sortOrder",active,version FROM forge.dance_levels WHERE id=$1 AND branch_id=$2 FOR UPDATE`,
      [context.params.id, a.branchId],
    ) : undefined;
    if (isUpdate && !existing) missing("Level not found.");
    if (existing) matchVersion(context, existing.version);
    const next = {
      name: body.name == null && existing ? existing.name : string(body.name, "name", 80).trim(),
      sortOrder: body.sortOrder == null ? existing?.sortOrder ?? 0 : integer(body.sortOrder, "sortOrder", 0, 1000),
      active: body.active == null ? existing?.active ?? true : bool(body.active, "active"),
    };
    if (!next.name) invalid("name is required.");
    if (await context.db.one("SELECT 1 FROM forge.dance_levels WHERE branch_id=$1 AND lower(name)=lower($2) AND id<>$3",
      [a.branchId, next.name, existing?.id ?? ""])) conflict("A level with this name already exists.");
    const levelId = existing?.id ?? id("lvl");
    if (existing) {
      await context.db.rows("UPDATE forge.dance_levels SET name=$2,sort_order=$3,active=$4,version=version+1 WHERE id=$1",
        [levelId, next.name, next.sortOrder, next.active]);
    } else {
      await insert(context.db, "dance_levels", {
        id: levelId, branch_id: a.branchId, name: next.name, sort_order: next.sortOrder, active: next.active, version: 1, created_at: new Date(),
      });
    }
    const version = (existing?.version ?? 0) + 1;
    await audit(context, isUpdate ? "dance_level.updated" : "dance_level.created", "dance_level", levelId, { name: next.name });
    etag(context, version);
    const result = { id: levelId, ...next, version };
    return isUpdate ? result : created(context, `/dance-levels/${levelId}`, result);
  });
}

// ---------- Batches ----------

type Batch = {
  id: string; name: string; styleId: string; levelId: string | null; instructorId: string | null; ageGroup: string | null;
  weekdays: number[]; startTime: string; durationMinutes: number; room: string | null; capacity: number;
  startsOn: string; endsOn: string | null; status: string; version: number; planId: string | null; instructorIds: string[];
};

const batchFields = `b.id,b.name,b.style_id AS "styleId",b.level_id AS "levelId",b.instructor_id AS "instructorId",
  b.age_group AS "ageGroup",b.weekdays,to_char(b.start_time,'HH24:MI') AS "startTime",b.duration_minutes AS "durationMinutes",
  b.room,b.capacity,b.starts_on::text AS "startsOn",b.ends_on::text AS "endsOn",b.status,b.version,b.plan_id AS "planId",
  ARRAY(SELECT bi.trainer_id FROM forge.batch_instructors bi WHERE bi.batch_id=b.id ORDER BY bi.position) AS "instructorIds"`;

const batchListFields = `${batchFields}, s.name AS "styleName", s.color AS "styleColor", l.name AS "levelName",
  (SELECT string_agg(t.name, ', ' ORDER BY bi.position) FROM forge.batch_instructors bi JOIN forge.trainers t ON t.id=bi.trainer_id WHERE bi.batch_id=b.id) AS "instructorName",
  (SELECT count(*)::int FROM forge.batch_members bm WHERE bm.batch_id=b.id AND bm.left_on IS NULL) AS "activeStudents",
  p.name AS "feeName", fee.id AS "feeVersionId", fee.price_minor::float8 AS "feeMinor", fee.duration_days AS "feeDays", fee.currency AS "feeCurrency"`;

const batchJoins = `FROM forge.batches b JOIN forge.dance_styles s ON s.id=b.style_id
  LEFT JOIN forge.dance_levels l ON l.id=b.level_id
  LEFT JOIN forge.plans p ON p.id=b.plan_id AND p.branch_id=b.branch_id
  LEFT JOIN LATERAL (SELECT v.id,v.price_minor,v.duration_days,v.currency FROM forge.plan_versions v
    WHERE v.plan_id=p.id AND v.effective_from<=(now() AT TIME ZONE 'UTC')::date+1 ORDER BY v.version_no DESC LIMIT 1) fee ON true`;

/** Fees are for people who may see fee plans; instructors see a batch without them. */
function visible(context: Context, row: object) {
  if (can(identify(context), "plans.view")) return row;
  return { ...row, planId: null, feeName: null, feeVersionId: null, feeMinor: null, feeDays: null, feeCurrency: null };
}

export function weekdaysInput(value: unknown): number[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 7) invalid("Choose at least one weekday.");
  const days = [...new Set(value.map((item) => integer(item, "weekdays", 1, 7)))].sort((x, y) => x - y);
  return days;
}

export function timeInput(value: unknown): string {
  const text = string(value, "startTime", 5);
  if (!TIME.test(text)) invalid("startTime must be HH:MM in 24-hour time.");
  return text;
}

/** `instructorId` alone still works: it replaces the list with that one instructor. */
function instructorsInput(body: Data, existing?: Batch): string[] {
  if (body.instructorIds !== undefined) {
    if (!Array.isArray(body.instructorIds) || body.instructorIds.length > 10) invalid("Choose up to 10 instructors.");
    return [...new Set(body.instructorIds.map((value) => string(value, "instructorIds", 64)))];
  }
  if (body.instructorId === undefined) return existing?.instructorIds ?? [];
  const one = optional(body.instructorId, "instructorId", 64);
  return one ? [one] : [];
}

async function batch(context: Context, lock = false): Promise<Batch> {
  const result = await context.db.one<Batch>(`SELECT ${batchFields} FROM forge.batches b WHERE b.id=$1 AND b.branch_id=$2${lock ? " FOR UPDATE" : ""}`,
    [context.params.id, identify(context).branchId]);
  if (!result) missing("Batch not found.");
  return result;
}

async function listBatches(context: Context) {
  queryKeys(context, ["status", "styleId"]);
  const a = identify(context);
  const status = context.query.get("status");
  const styleId = context.query.get("styleId");
  const items = await context.db.rows(`
    SELECT ${batchListFields} ${batchJoins}
    WHERE b.branch_id=$1 AND ($2::text IS NULL OR b.status=$2) AND ($3::text IS NULL OR b.style_id=$3)
      AND (NOT $4::bool OR EXISTS (SELECT 1 FROM forge.batch_instructors bi WHERE bi.batch_id=b.id AND bi.trainer_id=$5))
    ORDER BY (b.status='active') DESC, s.name, b.start_time, b.name LIMIT 300
  `, [a.branchId, status ? choice(status, "status", ["active", "paused", "archived"]) : null, styleId || null,
    a.role === "trainer", a.trainerId]);
  return { items: items.map((item) => visible(context, item as object)) };
}

async function getBatch(context: Context) {
  const a = identify(context);
  const item = await context.db.one(`SELECT ${batchListFields} ${batchJoins} WHERE b.id=$1 AND b.branch_id=$2`, [context.params.id, a.branchId]);
  if (!item) missing("Batch not found.");
  const students = await context.db.rows(`
    SELECT m.id,m.member_code AS "memberCode",m.first_name AS "firstName",m.last_name AS "lastName",
      bm.joined_on::text AS "joinedOn",bm.left_on::text AS "leftOn",
      EXISTS (SELECT 1 FROM forge.chat_members c WHERE c.batch_id=bm.batch_id AND c.member_id=m.id) AS "inChat"
    FROM forge.batch_members bm JOIN forge.members m ON m.id=bm.member_id
    WHERE bm.batch_id=$1 AND bm.branch_id=$2 AND m.status<>'anonymized'
    ORDER BY (bm.left_on IS NULL) DESC, m.first_name, m.last_name LIMIT 500
  `, [context.params.id, a.branchId]);
  etag(context, (item as { version: number }).version);
  return { ...visible(context, item as object), students };
}

async function writeBatch(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context);
  let recheckChat: string | null = null;
  const response = await context.db.transaction(async () => {
    const existing = isUpdate ? await batch(context, true) : undefined;
    if (existing) matchVersion(context, existing.version);
    const pick = <T,>(key: keyof Batch, parse: (value: unknown) => T, fallback: T): T =>
      body[key] === undefined ? (existing ? existing[key] as T : fallback) : parse(body[key]);
    const next = {
      name: pick("name", (v) => string(v, "name", 120).trim(), ""),
      styleId: pick("styleId", (v) => string(v, "styleId", 64), ""),
      levelId: pick("levelId", (v) => optional(v, "levelId", 64), null as string | null),
      instructorIds: instructorsInput(body, existing),
      instructorId: null as string | null,
      ageGroup: pick("ageGroup", (v) => optional(v, "ageGroup", 40), null as string | null),
      weekdays: pick("weekdays", weekdaysInput, [] as number[]),
      startTime: pick("startTime", timeInput, ""),
      durationMinutes: pick("durationMinutes", (v) => integer(v, "durationMinutes", 15, 480), 60),
      room: pick("room", (v) => optional(v, "room", 120), null as string | null),
      capacity: pick("capacity", (v) => integer(v, "capacity", 1, 500), 20),
      startsOn: pick("startsOn", (v) => day(v, "startsOn"), ""),
      endsOn: pick("endsOn", (v) => (v == null || v === "" ? null : day(v, "endsOn")), null as string | null),
      status: pick("status", (v) => choice(v, "status", ["active", "paused", "archived"]), "active"),
      planId: pick("planId", (v) => optional(v, "planId", 64), null as string | null),
    };
    next.instructorId = next.instructorIds[0] ?? null;
    if (!next.name) invalid("name is required.");
    if (!next.styleId) invalid("styleId is required.");
    if (!next.weekdays.length) invalid("Choose at least one weekday.");
    if (!next.startTime) invalid("startTime is required.");
    if (!next.startsOn) next.startsOn = gymDay((await branch(context)).timeZone);
    if (next.endsOn && next.endsOn < next.startsOn) invalid("endsOn must be on or after startsOn.");
    if (!await context.db.one("SELECT 1 FROM forge.dance_styles WHERE id=$1 AND branch_id=$2", [next.styleId, a.branchId])) missing("Dance style not found.");
    if (next.levelId && !await context.db.one("SELECT 1 FROM forge.dance_levels WHERE id=$1 AND branch_id=$2", [next.levelId, a.branchId])) missing("Level not found.");
    if (next.instructorIds.length && (await context.db.rows("SELECT id FROM forge.trainers WHERE id=ANY($1::text[]) AND branch_id=$2", [next.instructorIds, a.branchId])).length !== next.instructorIds.length) missing("Instructor not found.");
    if (next.planId && next.planId !== existing?.planId && !await context.db.one("SELECT 1 FROM forge.plans WHERE id=$1 AND branch_id=$2 AND active", [next.planId, a.branchId])) missing("Fee plan not found.");
    if (existing && next.capacity < existing.capacity && await context.db.one(
      "SELECT 1 FROM forge.batch_members WHERE batch_id=$1 AND left_on IS NULL HAVING count(*)>$2", [existing.id, next.capacity],
    )) conflict("Capacity is below the number of students in this batch.");
    const batchId = existing?.id ?? id("bat");
    const values = [next.name, next.styleId, next.levelId, next.instructorId, next.ageGroup, next.weekdays, next.startTime,
      next.durationMinutes, next.room, next.capacity, next.startsOn, next.endsOn, next.status];
    if (existing) {
      await context.db.rows(`
        UPDATE forge.batches SET name=$2,style_id=$3,level_id=$4,instructor_id=$5,age_group=$6,weekdays=$7::smallint[],
          start_time=$8::time,duration_minutes=$9,room=$10,capacity=$11,starts_on=$12::date,ends_on=$13::date,status=$14,
          plan_id=$15,version=version+1 WHERE id=$1
      `, [batchId, ...values, next.planId]);
      // Future sessions follow the batch: drop upcoming unbooked ones so they are regenerated with the new details.
      await context.db.rows(`
        DELETE FROM forge.classes c WHERE c.batch_id=$1 AND c.starts_at > now() AND c.status='scheduled'
          AND NOT EXISTS (SELECT 1 FROM forge.bookings k WHERE k.class_id=c.id)
      `, [batchId]);
    } else {
      await context.db.rows(`
        INSERT INTO forge.batches (id,branch_id,name,style_id,level_id,instructor_id,age_group,weekdays,start_time,duration_minutes,
          room,capacity,starts_on,ends_on,status,version,created_by,created_at,plan_id)
        VALUES ($1,$15,$2,$3,$4,$5,$6,$7::smallint[],$8::time,$9,$10,$11,$12::date,$13::date,$14,1,$16,now(),$17)
      `, [batchId, ...values, a.branchId, a.userId, next.planId]);
    }
    await context.db.rows("DELETE FROM forge.batch_instructors WHERE batch_id=$1", [batchId]);
    await context.db.rows(`
      INSERT INTO forge.batch_instructors (batch_id,trainer_id,branch_id,position)
      SELECT $1,t.id,$2,t.n-1 FROM unnest($3::text[]) WITH ORDINALITY AS t(id,n)
    `, [batchId, a.branchId, next.instructorIds]);
    const generated = next.status === "active" ? await scheduleAhead(context, batchId) : 0;
    const version = (existing?.version ?? 0) + 1;
    await audit(context, isUpdate ? "batch.updated" : "batch.created", "batch", batchId, { name: next.name, generated });
    etag(context, version);
    const result = { id: batchId, ...next, version, sessionsCreated: generated };
    // Someone may no longer be allowed in: an archived batch, or an instructor who was replaced.
    if (existing && (next.status === "archived" || existing.instructorIds.some((trainer) => !next.instructorIds.includes(trainer)))) recheckChat = batchId;
    return isUpdate ? result : created(context, `/batches/${batchId}`, result);
  });
  if (recheckChat) await refreshRooms(a.branchId, [recheckChat]);
  return response;
}

async function scheduleAhead(context: Context, batchId: string, weeks = 4): Promise<number> {
  const a = identify(context);
  const today = gymDay((await branch(context)).timeZone);
  try {
    const row = await context.db.one<{ count: number }>(
      "SELECT forge.generate_batch_sessions($1,$2::date,$3::date,$4) AS count", [batchId, today, addDays(today, weeks * 7), a.userId],
    );
    return row?.count ?? 0;
  } catch (error) {
    if ((error as { code?: string }).code === "23P01") conflict("The instructor already teaches another class at one of these times.");
    throw error;
  }
}

async function generateSessions(context: Context) {
  const body = await json(context);
  const weeks = body.weeks == null ? 4 : integer(body.weeks, "weeks", 1, 12);
  return context.db.transaction(async () => {
    const current = await batch(context, true);
    if (current.status !== "active") conflict("Only active batches can be scheduled.");
    const sessionsCreated = await scheduleAhead(context, current.id, weeks);
    await audit(context, "batch.sessions_generated", "batch", current.id, { weeks, sessionsCreated });
    return { id: current.id, sessionsCreated };
  });
}

/** Puts a student in a batch, and in its group chat unless told not to. Call it inside a transaction. */
export async function joinBatch(context: Context, batchId: string, memberId: string, joinedOn: string, joinChat: boolean): Promise<void> {
  const a = identify(context);
  const current = await context.db.one<{ capacity: number; status: string }>(
    "SELECT capacity,status FROM forge.batches WHERE id=$1 AND branch_id=$2 FOR UPDATE", [batchId, a.branchId]);
  if (!current) missing("Batch not found.");
  const active = await context.db.one<{ count: number }>(
    "SELECT count(*)::int AS count FROM forge.batch_members WHERE batch_id=$1 AND left_on IS NULL AND member_id<>$2", [batchId, memberId],
  );
  if ((active?.count ?? 0) >= current.capacity) conflict("This batch is full.", "batch-full");
  await context.db.rows(`
    INSERT INTO forge.batch_members (batch_id,member_id,branch_id,joined_on,created_by,created_at)
    VALUES ($1,$2,$3,$4::date,$5,now())
    ON CONFLICT (batch_id,member_id) DO UPDATE SET joined_on=excluded.joined_on,left_on=NULL
  `, [batchId, memberId, a.branchId, joinedOn, a.userId]);
  if (joinChat && current.status !== "archived") await joinChats(context, memberId, [batchId]);
  await audit(context, "batch.student_added", "batch", batchId, { memberId, joinChat });
}

async function addStudent(context: Context) {
  const body = await json(context);
  const memberId = string(body.memberId, "memberId", 64);
  // On unless staff untick it.
  const joinChat = body.joinChat == null ? true : bool(body.joinChat, "joinChat");
  return context.db.transaction(async () => {
    const current = await batch(context, true);
    const student = await member(context, memberId, { active: true });
    const joinedOn = body.joinedOn == null ? gymDay((await branch(context)).timeZone) : day(body.joinedOn, "joinedOn");
    await joinBatch(context, current.id, student.id, joinedOn, joinChat);
    return { batchId: current.id, memberId: student.id, joinedOn };
  });
}

async function removeStudent(context: Context) {
  const a = identify(context);
  const result = await context.db.transaction(async () => {
    const current = await batch(context, true);
    const today = gymDay((await branch(context)).timeZone);
    const row = await context.db.one(`
      UPDATE forge.batch_members SET left_on=greatest(joined_on,$4::date) WHERE batch_id=$1 AND member_id=$2 AND branch_id=$3 AND left_on IS NULL
      RETURNING member_id
    `, [current.id, context.params.memberId, a.branchId, today]);
    if (!row) missing("Student is not in this batch.");
    // Leaving the batch leaves its chat. Staff can add them to the chat again.
    await leaveChat(context, context.params.memberId ?? "", current.id);
    await audit(context, "batch.student_removed", "batch", current.id, { memberId: context.params.memberId });
    return { batchId: current.id, memberId: context.params.memberId ?? "", leftOn: today };
  });
  await removeFromRoom(a.branchId, result.batchId, result.memberId);
  return result;
}

// ---------- Guardians ----------

type GuardianLink = {
  id: string; fullName: string; relationship: string; phone: string | null; email: string | null; version: number;
  isPrimary: boolean; receivesBilling: boolean; receivesReminders: boolean; mediaConsent: boolean;
};

const guardianFields = `g.id,g.full_name AS "fullName",g.relationship,g.phone,g.email,g.version,
  mg.is_primary AS "isPrimary",mg.receives_billing AS "receivesBilling",mg.receives_reminders AS "receivesReminders",
  mg.media_consent AS "mediaConsent"`;

const RELATIONSHIPS = ["mother", "father", "parent", "grandparent", "sibling", "guardian", "other"] as const;

function guardianDetails(body: Data, existing?: GuardianLink) {
  const fullName = body.fullName == null && existing ? existing.fullName : string(body.fullName, "fullName", 200).trim();
  const relationship = body.relationship == null ? existing?.relationship ?? "parent" : choice(body.relationship, "relationship", RELATIONSHIPS);
  const phone = body.phone === undefined ? existing?.phone ?? null : optional(body.phone, "phone", 32);
  const email = body.email === undefined ? existing?.email ?? null : optional(body.email, "email", 320)?.toLowerCase() ?? null;
  if (!fullName) invalid("fullName is required.");
  if (phone && !/^\+?[0-9 ()-]{6,20}$/.test(phone)) invalid("Enter a valid phone number.");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) invalid("Enter a valid email address.");
  if (!phone && !email) invalid("Add a phone number or email so the guardian can be reached.");
  return { fullName, relationship, phone, email };
}

function linkFlags(body: Data, existing?: GuardianLink) {
  const flag = (key: "isPrimary" | "receivesBilling" | "receivesReminders" | "mediaConsent", fallback: boolean) =>
    body[key] == null ? existing?.[key] ?? fallback : bool(body[key], key);
  return {
    isPrimary: flag("isPrimary", false),
    receivesBilling: flag("receivesBilling", true),
    receivesReminders: flag("receivesReminders", true),
    mediaConsent: flag("mediaConsent", false),
  };
}

async function listGuardians(context: Context) {
  queryKeys(context, []);
  const student = await member(context);
  const items = await context.db.rows<GuardianLink>(`
    SELECT ${guardianFields} FROM forge.member_guardians mg JOIN forge.guardians g ON g.id=mg.guardian_id
    WHERE mg.member_id=$1 AND mg.branch_id=$2 ORDER BY mg.is_primary DESC, g.full_name LIMIT 20
  `, [student.id, identify(context).branchId]);
  return { items };
}

async function setPrimary(context: Context, memberId: string, guardianId: string, isPrimary: boolean) {
  if (isPrimary) {
    await context.db.rows("UPDATE forge.member_guardians SET is_primary=false WHERE member_id=$1 AND guardian_id<>$2 AND is_primary", [memberId, guardianId]);
  }
}

async function addGuardian(context: Context) {
  const a = identify(context);
  const body = await json(context);
  return context.db.transaction(async () => {
    const student = await member(context, context.params.id, { lock: true, active: true });
    const count = await context.db.one<{ count: number }>("SELECT count(*)::int AS count FROM forge.member_guardians WHERE member_id=$1", [student.id]);
    if ((count?.count ?? 0) >= 6) conflict("A student can have at most six guardians.");
    let guardianId: string;
    if (body.guardianId != null) {
      // Link an existing guardian (e.g. a parent with two children at the academy).
      guardianId = string(body.guardianId, "guardianId", 64);
      if (!await context.db.one("SELECT 1 FROM forge.guardians WHERE id=$1 AND branch_id=$2", [guardianId, a.branchId])) missing("Guardian not found.");
    } else {
      const details = guardianDetails(body);
      guardianId = id("grd");
      await insert(context.db, "guardians", {
        id: guardianId, branch_id: a.branchId, full_name: details.fullName, relationship: details.relationship,
        phone: details.phone, email: details.email, version: 1, created_at: new Date(),
      });
    }
    const flags = linkFlags({ isPrimary: (count?.count ?? 0) === 0, ...body });
    await setPrimary(context, student.id, guardianId, flags.isPrimary);
    const linked = await context.db.one(`
      INSERT INTO forge.member_guardians (member_id,guardian_id,branch_id,is_primary,receives_billing,receives_reminders,media_consent,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,now()) ON CONFLICT DO NOTHING RETURNING guardian_id
    `, [student.id, guardianId, a.branchId, flags.isPrimary, flags.receivesBilling, flags.receivesReminders, flags.mediaConsent]);
    if (!linked) conflict("This guardian is already linked to the student.");
    await audit(context, "guardian.linked", "member", student.id, { guardianId, mediaConsent: flags.mediaConsent });
    const item = await context.db.one<GuardianLink>(`
      SELECT ${guardianFields} FROM forge.member_guardians mg JOIN forge.guardians g ON g.id=mg.guardian_id
      WHERE mg.member_id=$1 AND mg.guardian_id=$2
    `, [student.id, guardianId]);
    return created(context, `/members/${student.id}/guardians`, item);
  });
}

async function updateGuardian(context: Context) {
  const a = identify(context);
  const body = await json(context);
  return context.db.transaction(async () => {
    const student = await member(context, context.params.id, { lock: true, active: true });
    const existing = await context.db.one<GuardianLink>(`
      SELECT ${guardianFields} FROM forge.member_guardians mg JOIN forge.guardians g ON g.id=mg.guardian_id
      WHERE mg.member_id=$1 AND mg.guardian_id=$2 AND mg.branch_id=$3 FOR UPDATE OF g, mg
    `, [student.id, context.params.guardianId, a.branchId]);
    if (!existing) missing("Guardian not found.");
    matchVersion(context, existing.version);
    const details = guardianDetails(body, existing);
    const flags = linkFlags(body, existing);
    await context.db.rows("UPDATE forge.guardians SET full_name=$2,relationship=$3,phone=$4,email=$5,version=version+1 WHERE id=$1",
      [existing.id, details.fullName, details.relationship, details.phone, details.email]);
    await setPrimary(context, student.id, existing.id, flags.isPrimary);
    await context.db.rows(`
      UPDATE forge.member_guardians SET is_primary=$3,receives_billing=$4,receives_reminders=$5,media_consent=$6
      WHERE member_id=$1 AND guardian_id=$2
    `, [student.id, existing.id, flags.isPrimary, flags.receivesBilling, flags.receivesReminders, flags.mediaConsent]);
    await audit(context, "guardian.updated", "member", student.id, { guardianId: existing.id, mediaConsent: flags.mediaConsent });
    etag(context, existing.version + 1);
    return { ...existing, ...details, ...flags, version: existing.version + 1 };
  });
}

async function unlinkGuardian(context: Context) {
  const a = identify(context);
  return context.db.transaction(async () => {
    const student = await member(context, context.params.id, { lock: true });
    const row = await context.db.one(
      "DELETE FROM forge.member_guardians WHERE member_id=$1 AND guardian_id=$2 AND branch_id=$3 RETURNING guardian_id",
      [student.id, context.params.guardianId, a.branchId],
    );
    if (!row) missing("Guardian not found.");
    // Remove the guardian's personal data once no student links to them.
    await context.db.rows(`
      DELETE FROM forge.guardians g WHERE g.id=$1 AND g.user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM forge.member_guardians mg WHERE mg.guardian_id=g.id)
    `, [context.params.guardianId]);
    await audit(context, "guardian.unlinked", "member", student.id, { guardianId: context.params.guardianId });
    return context.respond(undefined, 204);
  });
}

async function setDateOfBirth(context: Context) {
  const body = await json(context);
  return context.db.transaction(async () => {
    const student = await member(context, context.params.id, { lock: true, active: true });
    const dateOfBirth = body.dateOfBirth == null || body.dateOfBirth === "" ? null : day(body.dateOfBirth, "dateOfBirth");
    if (dateOfBirth && dateOfBirth > gymDay((await branch(context)).timeZone)) invalid("Date of birth cannot be in the future.");
    await context.db.rows("UPDATE forge.members SET date_of_birth=$2::date WHERE id=$1", [student.id, dateOfBirth]);
    await audit(context, "member.date_of_birth_updated", "member", student.id);
    return { id: student.id, dateOfBirth };
  });
}

export const danceRoutes: Route[] = [
  { method: "GET", path: "/dance-styles", access: staff, handler: listStyles },
  { method: "POST", path: "/dance-styles", access: management, handler: (context) => writeStyle(context, false) },
  { method: "PATCH", path: "/dance-styles/{id}", access: management, handler: (context) => writeStyle(context, true) },
  { method: "GET", path: "/dance-levels", access: staff, handler: listLevels },
  { method: "POST", path: "/dance-levels", access: management, handler: (context) => writeLevel(context, false) },
  { method: "PATCH", path: "/dance-levels/{id}", access: management, handler: (context) => writeLevel(context, true) },
  { method: "GET", path: "/batches", access: staff, handler: listBatches },
  { method: "POST", path: "/batches", access: management, handler: (context) => writeBatch(context, false) },
  { method: "GET", path: "/batches/{id}", access: staff, handler: getBatch },
  { method: "PATCH", path: "/batches/{id}", access: management, handler: (context) => writeBatch(context, true) },
  { method: "POST", path: "/batches/{id}/sessions", access: desk, handler: generateSessions },
  { method: "POST", path: "/batches/{id}/students", access: desk, handler: addStudent },
  { method: "POST", path: "/batches/{id}/students/{memberId}/remove", access: desk, handler: removeStudent },
  { method: "GET", path: "/members/{id}/guardians", access: desk, handler: listGuardians },
  { method: "POST", path: "/members/{id}/guardians", access: desk, handler: addGuardian },
  { method: "PATCH", path: "/members/{id}/guardians/{guardianId}", access: desk, handler: updateGuardian },
  { method: "DELETE", path: "/members/{id}/guardians/{guardianId}", access: desk, handler: unlinkGuardian },
  { method: "PUT", path: "/members/{id}/date-of-birth", access: desk, handler: setDateOfBirth },
];
