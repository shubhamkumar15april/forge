import "server-only";
import { desk, staff } from "../domain/access";
import { integer, json, queryKeys, string } from "../api/input";
import { conflict, forbidden, invalid, missing } from "../api/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { chatAvailable, deleteRoomMessage, purgeFromRooms, refreshRooms, removeFromRoom, signTicket } from "../platform/chat-rooms";
import { deleteObject, mediaStore, presign } from "../platform/r2";
import { audit } from "../services/audit";
import { roomFor } from "./student-app-media";
import { student } from "./student-app-shared";
import { member } from "./members";
import { can } from "../../lib/access/permissions";
import { ACADEMY_GROUP, groupRules, normalizeExtras, type AppExtras, type ChatMedia } from "../../lib/student-app/config";
import { MAX_PICTURE_BYTES } from "../../lib/media/plan";

/*
 * Group chat. Every batch has a group (its id is the batch id), the academy has one
 * for everyone, and staff can make groups of their own (forge.chat_groups). This file decides who is in a group and what they may send; the
 * messages live in Durable Objects (worker/chat-room.mjs), never in Postgres.
 */

const ACADEMY_NAME = "Whole academy";

const FILE_TYPES = {
  "image/webp": { kind: "picture", rule: "pictures", ext: "webp", max: MAX_PICTURE_BYTES },
  "image/jpeg": { kind: "picture", rule: "pictures", ext: "jpg", max: MAX_PICTURE_BYTES },
  "image/png": { kind: "picture", rule: "pictures", ext: "png", max: MAX_PICTURE_BYTES },
  "video/mp4": { kind: "video", rule: "videos", ext: "mp4", max: 500_000_000 },
  "video/webm": { kind: "video", rule: "videos", ext: "webm", max: 500_000_000 },
  "application/pdf": { kind: "file", rule: "files", ext: "pdf", max: 10_000_000 },
} as const satisfies Record<string, { kind: string; rule: ChatMedia; ext: string; max: number }>;
/** What one student may send at once: a few minutes of compressed video. */
const STUDENT_MAX_BYTES = 100_000_000;
const CHAT_KEY = /^chat\/[A-Za-z0-9_-]{2,64}\/[A-Za-z0-9_-]{2,64}\/[a-f0-9]{32}\.(webp|jpg|png|mp4|webm|pdf)$/;

export async function chatSettings(context: Context): Promise<AppExtras["chat"]> {
  const row = await context.db.one<{ chat: unknown }>("SELECT extras->'chat' AS chat FROM forge.app_settings WHERE branch_id=$1", [identify(context).branchId]);
  return normalizeExtras({ chat: row?.chat }).chat;
}

interface Group { id: string; name: string }

/**
 * The group, if the caller is in it: students their own batches' groups and the
 * academy group, instructors the batches they teach, other staff every group.
 */
async function findGroup(context: Context, groupId: string, settings?: AppExtras["chat"]): Promise<Group> {
  const a = identify(context);
  const isStudent = a.role === "member";
  const gone = isStudent ? "You are not in this group." : "Chat group not found.";
  if (groupId === ACADEMY_GROUP) {
    if (!(settings ?? await chatSettings(context)).academyGroup) missing(gone);
    return { id: ACADEMY_GROUP, name: ACADEMY_NAME };
  }
  const row = await context.db.one<{ name: string; joined: boolean; teaches: boolean }>(`
    SELECT b.name,EXISTS (SELECT 1 FROM forge.chat_members c WHERE c.batch_id=b.id AND c.member_id=$3) AS joined,
      EXISTS(SELECT 1 FROM forge.batch_instructors bi WHERE bi.batch_id=b.id AND bi.trainer_id=$4) AS teaches
    FROM forge.batches b WHERE b.id=$1 AND b.branch_id=$2 AND b.status<>'archived'
  `, [groupId, a.branchId, isStudent ? a.memberId : null, a.trainerId]) ?? await context.db.one<{ name: string; joined: boolean; teaches: boolean }>(`
    SELECT g.name,EXISTS (SELECT 1 FROM forge.chat_members c WHERE c.batch_id=g.id AND c.member_id=$3) AS joined,false AS teaches
    FROM forge.chat_groups g WHERE g.id=$1 AND g.branch_id=$2 AND g.archived_at IS NULL
  `, [groupId, a.branchId, isStudent ? a.memberId : null]);
  if (!row || (isStudent && !row.joined) || (a.role === "trainer" && !row.teaches)) missing(gone);
  return { id: groupId, name: row.name };
}

/** A pass to open one group's socket. Everything the chat server enforces is inside it. */
async function ticket(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const isStudent = a.role === "member";
  const studentId = isStudent ? student(context).memberId : null;
  if (!chatAvailable()) conflict("Chat works on the live academy site only.", "chat-unavailable");
  const settings = await chatSettings(context);
  const group = await findGroup(context, context.params.id ?? "", settings);
  let full = a.displayName;
  let name = a.displayName;
  if (studentId) {
    // Students see each other by first name and initial; staff see the full name.
    const row = await context.db.one<{ first: string; last: string }>(
      "SELECT first_name AS first,last_name AS last FROM forge.members WHERE id=$1 AND branch_id=$2 AND status<>'anonymized'", [studentId, a.branchId]);
    if (!row) missing("Student not found.");
    full = `${row.first} ${row.last}`.trim();
    name = row.last ? `${row.first} ${row.last[0]}.` : row.first;
  }
  const rules = groupRules(settings, group.id);
  return {
    ticket: signTicket({ branch: a.branchId, group: group.id, user: a.userId, member: studentId, name, full, staff: !isStudent, rules }),
    group, rules, moderator: !isStudent && can(a, "chat.manage"),
  };
}

/** An upload link for one file in one group. Students only when the academy allows that kind there. */
async function upload(context: Context) {
  const a = identify(context);
  const isStudent = a.role === "member";
  if (isStudent) student(context);
  const body = await json(context, 2_048);
  const store = mediaStore();
  if (!store) conflict("File storage is not set up yet, so files can't be sent.", "uploads-not-configured");
  const type = FILE_TYPES[string(body.contentType, "contentType", 40) as keyof typeof FILE_TYPES];
  if (!type) invalid("Only photos, videos and PDF documents can be sent.");
  const size = integer(body.size, "size", 1);
  const max = isStudent ? Math.min(type.max, STUDENT_MAX_BYTES) : type.max;
  if (size > max) invalid(`The file is too big. Keep it under ${Math.round(max / 1_000_000)} MB.`);
  const settings = await chatSettings(context);
  const group = await findGroup(context, context.params.id ?? "", settings);
  if (isStudent && !groupRules(settings, group.id)[type.rule]) forbidden("The academy has switched this off for students in this group.");
  await roomFor(context, store, size);
  const key = `chat/${a.branchId}/${group.id}/${id("f").slice(2)}.${type.ext}`;
  const contentType = body.contentType as string;
  await audit(context, "chat.upload_started", "chat_group", group.id, { key, contentType, size });
  return created(context, `/${key.replace(/^chat\//, "chat/files/")}`, {
    ref: key, kind: type.kind, contentType,
    uploadUrl: presign(store, "PUT", key, { expiresSeconds: 900, headers: { "content-type": contentType, "content-length": String(size) } }),
  });
}

/** Sends a group's member to a short-lived R2 link, or with `?link=1` returns the link. */
async function openFile(context: Context) {
  queryKeys(context, ["link"]);
  const a = identify(context);
  const { branchId, groupId = "", file } = context.params;
  const key = `chat/${branchId}/${groupId}/${file}`;
  const store = mediaStore();
  if (!store || !CHAT_KEY.test(key) || branchId !== a.branchId) missing("File not found.");
  if (a.role !== "member" && !can(a, "chat.view")) forbidden("You do not have access to group chats.");
  await findGroup(context, groupId);
  const url = presign(store, "GET", key, { expiresSeconds: /\.(mp4|webm)$/.test(key) ? 6 * 3600 : 300 });
  if (context.query.get("link") === "1") return { url };
  context.headers.set("Location", url);
  return new Response(null, { status: 302, headers: context.headers });
}

// ---------- Staff ----------

async function listGroups(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const settings = await chatSettings(context);
  const batches = await context.db.rows<Group & { students: number }>(`
    SELECT b.id,b.name,(SELECT count(*)::int FROM forge.chat_members c WHERE c.batch_id=b.id) AS students
    FROM forge.batches b WHERE b.branch_id=$1 AND b.status<>'archived' AND (NOT $2::bool OR EXISTS (SELECT 1 FROM forge.batch_instructors bi WHERE bi.batch_id=b.id AND bi.trainer_id=$3))
    ORDER BY b.name,b.id LIMIT 300
  `, [a.branchId, a.role === "trainer", a.trainerId]);
  // Instructors see the batches they teach, so not the groups staff made.
  const own = a.role === "trainer" ? [] : await context.db.rows<Group & { students: number }>(`
    SELECT g.id,g.name,(SELECT count(*)::int FROM forge.chat_members c WHERE c.batch_id=g.id) AS students
    FROM forge.chat_groups g WHERE g.branch_id=$1 AND g.archived_at IS NULL ORDER BY g.name,g.id LIMIT 100
  `, [a.branchId]);
  return {
    available: chatAvailable(),
    groups: [
      ...(settings.academyGroup ? [{ id: ACADEMY_GROUP, name: ACADEMY_NAME, students: null, custom: false }] : []),
      ...own.map((group) => ({ ...group, custom: true })),
      ...batches.map((group) => ({ ...group, custom: false })),
    ],
  };
}

async function createGroup(context: Context) {
  const a = identify(context);
  const name = string((await json(context, 2_048)).name, "Group name", 60);
  return context.db.transaction(async () => {
    const found = await context.db.one<{ n: number; same: boolean }>(
      "SELECT count(*)::int AS n,coalesce(bool_or(lower(name)=lower($2)),false) AS same FROM forge.chat_groups WHERE branch_id=$1 AND archived_at IS NULL", [a.branchId, name]);
    if (found?.same) conflict("There is already a group with this name.", "group-exists");
    if ((found?.n ?? 0) >= 40) conflict("You can have up to 40 groups of your own. Delete one first.", "too-many-groups");
    const groupId = id("grp");
    await context.db.rows("INSERT INTO forge.chat_groups (id,branch_id,name,created_by) VALUES ($1,$2,$3,$4)", [groupId, a.branchId, name, a.userId]);
    await audit(context, "chat.group_created", "chat_group", groupId, { name });
    return created(context, `/chat/groups/${groupId}`, { id: groupId, name });
  });
}

/** Closes a group staff made. It is only hidden, so erasing a student still reaches its messages. */
async function deleteGroup(context: Context) {
  const a = identify(context);
  const groupId = context.params.id ?? "";
  await context.db.transaction(async () => {
    const found = await context.db.one("UPDATE forge.chat_groups SET archived_at=now() WHERE id=$1 AND branch_id=$2 AND archived_at IS NULL RETURNING id", [groupId, a.branchId]);
    if (!found) missing("Chat group not found. A batch's group closes when the batch is archived.");
    await context.db.rows("DELETE FROM forge.chat_members WHERE batch_id=$1 AND branch_id=$2", [groupId, a.branchId]);
    await audit(context, "chat.group_deleted", "chat_group", groupId);
  });
  await refreshRooms(a.branchId, [groupId]);
  return { deleted: true };
}

async function batchGroup(context: Context): Promise<Group> {
  if (context.params.id === ACADEMY_GROUP) conflict("Every student is in the whole-academy group.", "everyone-group");
  return findGroup(context, context.params.id ?? "");
}

async function groupStudents(context: Context) {
  queryKeys(context, []);
  const group = await batchGroup(context);
  const items = await context.db.rows(`
    SELECT m.id,m.member_code AS "memberCode",m.first_name AS "firstName",m.last_name AS "lastName",
      EXISTS (SELECT 1 FROM forge.users u WHERE u.member_id=m.id AND u.status='active') AS "hasLogin"
    FROM forge.chat_members c JOIN forge.members m ON m.id=c.member_id
    WHERE c.batch_id=$1 AND c.branch_id=$2 AND m.status<>'anonymized'
    ORDER BY m.first_name,m.last_name,m.id LIMIT 500
  `, [group.id, identify(context).branchId]);
  return { items };
}

/** Adds one student to chats of this branch. Run inside the caller's transaction. */
export async function joinChats(context: Context, memberId: string, batchIds: string[]): Promise<void> {
  if (!batchIds.length) return;
  const a = identify(context);
  const found = await context.db.one<{ n: number }>(
    `SELECT ((SELECT count(*) FROM forge.batches WHERE branch_id=$1 AND status<>'archived' AND id=ANY($2::text[]))
      +(SELECT count(*) FROM forge.chat_groups WHERE branch_id=$1 AND archived_at IS NULL AND id=ANY($2::text[])))::int AS n`, [a.branchId, batchIds]);
  if (found?.n !== batchIds.length) invalid("A chosen chat group no longer exists. Reload and try again.");
  await context.db.rows(`
    INSERT INTO forge.chat_members (batch_id,member_id,branch_id,added_by)
    SELECT unnest($3::text[]),$2,$1,$4 ON CONFLICT DO NOTHING
  `, [a.branchId, memberId, batchIds, a.userId]);
}

/** The optional `chatGroupIds` of a new student. */
export function chatGroupIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  // The academy group needs no row: everyone is in it.
  if (!Array.isArray(value) || value.length > 20) invalid("Choose up to 20 chat groups.");
  return [...new Set(value.map((item) => string(item, "chatGroupIds", 64)))].filter((groupId) => groupId !== ACADEMY_GROUP);
}

/** Takes a student out of one batch chat. `removeFromRoom` cuts their open connection afterwards. */
export async function leaveChat(context: Context, memberId: string, batchId: string): Promise<boolean> {
  const row = await context.db.one("DELETE FROM forge.chat_members WHERE batch_id=$1 AND member_id=$2 AND branch_id=$3 RETURNING batch_id",
    [batchId, memberId, identify(context).branchId]);
  return Boolean(row);
}

async function addToGroup(context: Context) {
  const body = await json(context, 2_048);
  const memberId = string(body.memberId, "memberId", 64);
  return context.db.transaction(async () => {
    const group = await batchGroup(context);
    const found = await member(context, memberId, { active: true });
    await joinChats(context, found.id, [group.id]);
    await audit(context, "chat.student_added", "chat_group", group.id, { memberId: found.id });
    return { groupId: group.id, memberId: found.id };
  });
}

async function removeFromGroup(context: Context) {
  const a = identify(context);
  const memberId = context.params.memberId ?? "";
  const group = await context.db.transaction(async () => {
    const found = await batchGroup(context);
    if (!await leaveChat(context, memberId, found.id)) missing("Student is not in this group.");
    await audit(context, "chat.student_removed", "chat_group", found.id, { memberId });
    return found;
  });
  await removeFromRoom(a.branchId, group.id, memberId);
  return { groupId: group.id, memberId };
}

async function removeMessage(context: Context) {
  const a = identify(context);
  const group = await findGroup(context, context.params.id ?? "");
  const seq = integer(Number(context.params.seq), "seq", 1);
  if (!chatAvailable()) conflict("Chat works on the live academy site only.", "chat-unavailable");
  const result = await deleteRoomMessage(a.branchId, group.id, seq);
  if (!result?.deleted) missing("Message not found.");
  await audit(context, "chat.message_deleted", "chat_group", group.id, { seq });
  await deleteFiles(result.media);
  return { deleted: true };
}

async function deleteFiles(keys: string[]) {
  const store = mediaStore();
  if (!store) return;
  // A Worker on the free plan may make 50 outside requests at once.
  await Promise.all(keys.filter((key) => CHAT_KEY.test(key)).slice(0, 20).map((key) => deleteObject(store, key).catch(() => false)));
}

/** A deleted or anonymized student's messages and files go too. Run after their records are saved. */
export async function purgeStudentChats(context: Context, memberId: string): Promise<void> {
  const a = identify(context);
  if (!chatAvailable()) return;
  // A Worker may make 50 outside requests at once, so the newest 44 groups.
  const rows = await context.db.rows<{ id: string }>(`
    SELECT id FROM (SELECT id,status<>'archived' AS live,created_at FROM forge.batches WHERE branch_id=$1
      UNION ALL SELECT id,archived_at IS NULL,created_at FROM forge.chat_groups WHERE branch_id=$1) g
    ORDER BY live DESC,created_at DESC LIMIT 44`, [a.branchId]);
  await deleteFiles(await purgeFromRooms(a.branchId, [ACADEMY_GROUP, ...rows.map((row) => row.id)], memberId));
}

export const chatRoutes: Route[] = [
  { method: "GET", path: "/chat/groups", access: staff, handler: listGroups },
  { method: "POST", path: "/chat/groups", access: desk, handler: createGroup },
  { method: "POST", path: "/chat/groups/{id}/remove", access: desk, handler: deleteGroup },
  { method: "POST", path: "/chat/groups/{id}/ticket", access: staff, handler: ticket },
  { method: "POST", path: "/chat/groups/{id}/files", access: staff, handler: upload },
  { method: "GET", path: "/chat/groups/{id}/students", access: staff, handler: groupStudents },
  { method: "POST", path: "/chat/groups/{id}/students", access: desk, handler: addToGroup },
  { method: "POST", path: "/chat/groups/{id}/students/{memberId}/remove", access: desk, handler: removeFromGroup },
  { method: "POST", path: "/chat/groups/{id}/messages/{seq}/remove", access: desk, handler: removeMessage },
  { method: "GET", path: "/chat/files/{branchId}/{groupId}/{file}", access: "session", handler: openFile },
  { method: "POST", path: "/app/chat/{id}/ticket", access: ["member"], handler: ticket },
  { method: "POST", path: "/app/chat/{id}/files", access: ["member"], handler: upload },
];
