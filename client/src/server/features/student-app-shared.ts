import "server-only";
import { optional, string } from "../api/input";
import { identify, type Context } from "../api/context";
import { conflict, forbidden, invalid } from "../api/problem";
import { MEDIA_KEY } from "../../lib/student-app/config";

/** Small rules shared by every part of the student app's API. */

export function ref(value: unknown, field: string, check: (v: string) => boolean, message: string): string | null {
  const text = optional(value, field, 600);
  if (text !== null && !check(text)) invalid(message);
  return text;
}

/** Uploaded files may only be used by the branch that uploaded them. */
export function ownMedia(context: Context, value: string | null): string | null {
  if (value && MEDIA_KEY.test(value) && value.split("/")[1] !== identify(context).branchId) invalid("That file belongs to another branch.");
  return value;
}

export function student(context: Context): { branchId: string; memberId: string } {
  const a = identify(context);
  if (a.role !== "member") forbidden("The student app needs a student login.");
  if (!a.memberId) forbidden("This login is not linked to a student yet. Ask the front desk to link it.");
  return { branchId: a.branchId, memberId: a.memberId };
}

// ---------- Who gets it ----------

const MAX_TARGETS = 200;
const TARGET = /^(batch|style|student):([A-Za-z0-9_-]{2,64})$/;

/** `all`, or any mix of batches, dance styles and students, each checked to belong to this branch. */
export async function targetsInput(context: Context, value: unknown): Promise<string[]> {
  if (!Array.isArray(value) || !value.length || value.length > MAX_TARGETS) invalid(`Choose who this is for: everyone, or up to ${MAX_TARGETS} batches, styles and students.`);
  const targets = [...new Set(value.map((item) => string(item, "targets", 80)))];
  if (targets.includes("all")) return ["all"];
  const ids: Record<string, string[]> = { batch: [], style: [], student: [] };
  for (const target of targets) {
    const match = TARGET.exec(target);
    if (!match) invalid("Invalid targets.");
    ids[match[1]!]!.push(match[2]!);
  }
  const found = await context.db.one<{ n: number }>(`
    SELECT ((SELECT count(*) FROM forge.batches WHERE branch_id=$1 AND id=ANY($2::text[]))
      +(SELECT count(*) FROM forge.dance_styles WHERE branch_id=$1 AND id=ANY($3::text[]))
      +(SELECT count(*) FROM forge.members WHERE branch_id=$1 AND status<>'anonymized' AND id=ANY($4::text[])))::int AS n
  `, [identify(context).branchId, ids.batch, ids.style, ids.student]);
  if (found?.n !== targets.length) invalid("A chosen batch, style or student no longer exists. Remove it and try again.");
  return targets;
}

/** $1 branch, $2 student. `mine`: the student's batches. `aim`: every target that reaches the student. */
export const aimSql = `mine AS MATERIALIZED (
    SELECT b.id AS batch_id,b.style_id FROM forge.batch_members bm JOIN forge.batches b ON b.id=bm.batch_id
    WHERE bm.member_id=$2 AND bm.branch_id=$1 AND bm.left_on IS NULL AND b.status<>'archived'
  ), aim AS MATERIALIZED (
    SELECT array_agg(t) AS t FROM (SELECT 'all' UNION SELECT 'student:'||$2 UNION SELECT 'batch:'||batch_id FROM mine UNION SELECT 'style:'||style_id FROM mine) x(t)
  )`;

/** Names of the students that `targets` lists or shout outs mention, for the staff page. */
export async function studentNames(context: Context, ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const rows = await context.db.rows<{ id: string; name: string }>(`
    SELECT id,first_name||' '||last_name||' ('||member_code||')' AS name FROM forge.members WHERE branch_id=$1 AND status<>'anonymized' AND id=ANY($2::text[])
  `, [identify(context).branchId, [...new Set(ids)]]);
  return Object.fromEntries(rows.map((row) => [row.id, row.name]));
}

/** Forgets a student who is deleted or anonymized: their leave, bookings and anything published only for them. */
export async function forgetStudent(context: Context, branchId: string, memberId: string): Promise<void> {
  const target = `student:${memberId}`;
  // Razorpay would go on charging someone Forge no longer knows.
  const live = await context.db.one<{ kind: string }>(`
    SELECT 'autopay' AS kind FROM forge.autopay_mandates WHERE member_id=$1 AND status IN ('creating','created','active','pending','halted','paused')
    UNION ALL SELECT 'link' FROM forge.payment_links WHERE member_id=$1 AND status IN ('creating','created')
    UNION ALL SELECT 'course' FROM forge.course_orders WHERE member_id=$1 AND status IN ('creating','created') AND expires_at>now() LIMIT 1
  `, [memberId]);
  if (live) conflict(live.kind === "autopay" ? "Turn off this student's autopay first, so they are not charged again."
    : live.kind === "course" ? "This student is paying for a course right now. Try again in an hour." : "Cancel this student's open payment link first.");
  await context.db.rows("DELETE FROM forge.staff_notifications WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  // Nightly summaries keep the amounts and lose the name.
  await context.db.rows(`
    UPDATE forge.staff_notifications n SET data=jsonb_set(n.data,'{payments}',(SELECT coalesce(jsonb_agg(
        CASE WHEN p.item->>'memberId'=$2 THEN p.item||'{"memberName":"Removed student","memberId":null,"note":null}' ELSE p.item END ORDER BY p.nr),'[]')
      FROM jsonb_array_elements(n.data->'payments') WITH ORDINALITY p(item,nr)))
    WHERE n.branch_id=$1 AND n.kind='daily_summary' AND n.data->'payments' @> jsonb_build_array(jsonb_build_object('memberId',$2::text))
  `, [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.chat_members WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.course_progress WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.course_access WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  // Sales with an invoice stay in the books.
  await context.db.rows("DELETE FROM forge.course_orders WHERE branch_id=$1 AND member_id=$2 AND invoice_id IS NULL AND payment_id IS NULL", [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.app_leave_requests WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.app_slot_bookings WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  await context.db.rows("DELETE FROM forge.meeting_attendance WHERE branch_id=$1 AND member_id=$2", [branchId, memberId]);
  // A class planned for this student alone has nobody left to teach.
  await context.db.rows("UPDATE forge.meetings SET status='cancelled',version=version+1 WHERE branch_id=$1 AND targets=ARRAY[$2::text] AND status='scheduled'", [branchId, target]);
  await context.db.rows("UPDATE forge.meetings SET targets=array_remove(targets,$2::text) WHERE branch_id=$1 AND $2::text=ANY(targets)", [branchId, target]);
  await context.db.rows("DELETE FROM forge.app_items WHERE branch_id=$1 AND targets=ARRAY[$2::text]", [branchId, target]);
  await context.db.rows("UPDATE forge.app_items SET targets=array_remove(targets,$2::text) WHERE branch_id=$1 AND $2::text=ANY(targets)", [branchId, target]);
  await context.db.rows("UPDATE forge.app_slots SET targets=array_remove(targets,$2::text) WHERE branch_id=$1 AND $2::text=ANY(targets) AND cardinality(targets)>1", [branchId, target]);
}
