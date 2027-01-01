import { branch, type Branch } from "./branches";
import { desk, management } from "../domain/access";
import { recordInvoice } from "./billing";
import { addDays, gymDay } from "../domain/dates";
import { planFeeDueDate } from "../domain/access-rules";
import { audit } from "../services/audit";
import { conflict, invalid, missing, Problem } from "../api/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { day, integer, json, object, optional, string } from "../api/input";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { idempotent } from "../services/idempotency";
import { assignTrainer, createMemberRecord, member } from "./members";
import { chatGroupIds, joinChats } from "./chat";
import { joinBatch } from "./dance";
import { withStudentLogin } from "./student-logins";
import { syncMemberBiometricsBestEffort } from "./biometrics";
import { stopAutopayBestEffort } from "./online-payments";

type Membership = {
  id: string; member_id: string; plan_version_id: string; start_date: string; end_date: string;
  status: string; cancel_effective_date: string | null;
};
type PlanVersion = {
  id: string; plan_name: string; version_no: number; duration_days: number; price_minor: string; currency: string;
};

export async function reconcileMember(context: Context, b: Branch, memberId: string, today: string) {
  await context.db.rows("SELECT forge.reconcile_member($1,$2,$3,$4)", [b.id, memberId, today, b.timeZone]);
}

async function lockedMembership(context: Context, b: Branch, today: string): Promise<Membership> {
  const current = await context.db.one<Membership>("SELECT * FROM forge.memberships WHERE id=$1 AND branch_id=$2", [context.params.id, b.id]);
  if (!current) missing("Enrolment not found.");
  await reconcileMember(context, b, current.member_id, today);
  const m = await context.db.one<Membership>("SELECT * FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE", [current.id, b.id]);
  if (!m) missing("Enrolment not found.");
  return m;
}

async function planVersion(context: Context, planVersionId: string, allowArchived = false): Promise<PlanVersion> {
  const item = await context.db.one<PlanVersion & { active: boolean }>(`
    SELECT v.id,v.version_no,v.duration_days,v.price_minor,v.currency,p.name AS plan_name,p.active
    FROM forge.plan_versions v JOIN forge.plans p ON p.id=v.plan_id
    WHERE p.branch_id=$1 AND v.id=$2 FOR SHARE OF p
  `, [identify(context).branchId, planVersionId]);
  if (!item) missing("Plan version not found.");
  if (!item.active && !allowArchived) invalid("Archived plans cannot be selected.");
  return item;
}

async function event(context: Context, membershipId: string, type: string, on: string, payload: Record<string, unknown> = {}) {
  const s = identify(context);
  await context.db.rows("SELECT forge.append_membership_event($1,$2,$3,$4,$5,$6::jsonb)", [
    s.branchId, membershipId, type, on, s.userId, JSON.stringify(payload),
  ]);
}

export async function createMembership(
  context: Context, b: Branch, memberId: string, versionId: string, startDate: string, today: string,
  previousMembershipId: string | null = null,
  /** Autopay keeps the student on the plan they agreed to, and covers them until the next charge. */
  autopay?: { coverUntil: string | null },
  admissionFeeMinor = 0,
) {
  const a = identify(context);
  const plan = await planVersion(context, versionId, Boolean(autopay));
  const planEnd = addDays(startDate, plan.duration_days - 1);
  const endDate = autopay?.coverUntil && autopay.coverUntil > planEnd ? autopay.coverUntil : planEnd;
  const conflicting = await context.db.one(`
    SELECT 1 FROM forge.memberships m WHERE m.branch_id=$1 AND m.member_id=$2 AND m.status<>'cancelled'
      AND (m.start_date<=$4 AND m.end_date>=$3 OR EXISTS
        (SELECT 1 FROM forge.freezes f WHERE f.membership_id=m.id AND f.status IN ('scheduled','active')))
    LIMIT 1
  `, [b.id, memberId, startDate, endDate]);
  if (conflicting) conflict("Enrolment overlaps an existing enrolment or freeze.", "membership-overlap");
  const price = Number(plan.price_minor) - await takeDiscount(context, memberId, Number(plan.price_minor));
  const membership = { id: id("ms"), startDate, endDate, status: startDate > today ? "scheduled" : "active" };
  await insert(context.db, "memberships", {
    id: membership.id, branch_id: b.id, member_id: memberId, plan_version_id: plan.id,
    start_date: startDate, end_date: endDate, status: membership.status, price_minor: price,
    currency: plan.currency, previous_membership_id: previousMembershipId, created_by: a.userId, created_at: new Date(),
  });
  // The plan fee is owed when the plan starts (or today, for a backdated start). The door's
  // "days after the due date" grace in the access rules is the only grace period.
  const dueDate = planFeeDueDate(startDate, today);
  const discounted = price < Number(plan.price_minor);
  const invoice = await recordInvoice(context, b, memberId, today, dueDate, [{
    description: `${previousMembershipId ? "Renewal: " : ""}${plan.plan_name} (v${plan.version_no})${discounted ? ", after discount" : ""}`,
    quantity: 1, unitPriceMinor: price, planVersionId: plan.id,
  }, ...(admissionFeeMinor ? [{ description: "Admission fee", quantity: 1, unitPriceMinor: admissionFeeMinor, planVersionId: null }] : [])],
  membership.id, plan.currency);
  await event(context, membership.id, previousMembershipId ? "renewed" : "created", startDate);
  await audit(context, previousMembershipId ? "membership.renewed" : "enrollment.created", "membership", membership.id,
    { memberId, invoiceNumber: invoice.number, ...(previousMembershipId ? { previousMembershipId } : {}) });
  return { membership, invoice };
}

/**
 * The student's discount for one fee invoice, using up one of its turns when it is limited.
 * A discount that would cover the whole fee is left alone rather than making a free invoice.
 */
async function takeDiscount(context: Context, memberId: string, price: number): Promise<number> {
  const row = await context.db.one<{ amount: number | null; left: number | null }>(
    'SELECT discount_minor::float8 AS amount,discount_left AS "left" FROM forge.members WHERE id=$1 FOR UPDATE', [memberId]);
  if (!row?.amount || row.left === 0 || row.amount >= price) return 0;
  if (row.left !== null) await context.db.rows("UPDATE forge.members SET discount_left=discount_left-1 WHERE id=$1", [memberId]);
  return row.amount;
}

async function enroll(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const memberId = optional(input.memberId, "memberId", 64);
  const trainerId = optional(input.trainerId, "trainerId", 64);
  const versionId = string(input.planVersionId, "planVersionId", 64);
  const startDate = day(input.startDate, "startDate");
  if (Boolean(memberId) === Boolean(input.member)) invalid("Select an existing student or enter the new student's details.");
  const today = gymDay(b.timeZone);
  let affectedMemberId: string | null = null;
  const chats = chatGroupIds(input.chatGroupIds);
  const batchId = optional(input.batchId, "batchId", 64);
  const admissionFeeMinor = input.admissionFeeMinor == null ? 0 : integer(input.admissionFeeMinor, "admissionFeeMinor", 0);
  const response = await idempotent(context, input, async () => {
    const m = memberId ? await member(context, memberId, { lock: true }) : await createMemberRecord(context, object(input.member));
    if (m.status === "anonymized") conflict("Anonymized students cannot be enrolled.");
    if (memberId) await reconcileMember(context, b, memberId, today);
    // A new student's discount arrives with their details; it must be smaller than the fee.
    const offered = memberId ? 0 : object(input.member).discountMinor;
    if (typeof offered === "number" && offered > 0 && offered >= Number((await planVersion(context, versionId)).price_minor)) {
      invalid("The discount must be less than the fee.");
    }
    const result = await createMembership(context, b, m.id, versionId, startDate, today, null, undefined, admissionFeeMinor);
    if (batchId) await joinBatch(context, batchId, m.id, startDate, false);
    if (trainerId) await assignTrainer(context, m.id, trainerId, today);
    await joinChats(context, m.id, chats);
    affectedMemberId = m.id;
    return { status: 201, location: `/members/${m.id}`, body: { member: { id: m.id, memberCode: m.memberCode }, ...result } };
  });
  if (affectedMemberId) await syncMemberBiometricsBestEffort(context, affectedMemberId);
  // A new student gets their app login.
  return withStudentLogin(context, response, memberId ? null : affectedMemberId, input.createLogin);
}

async function renew(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const versionId = string(input.planVersionId, "planVersionId", 64);
  let renewedMemberId: string | null = null;
  const response = await idempotent(context, input, async () => {
    const previous = await lockedMembership(context, b, today);
    const m = await member(context, previous.member_id, { active: true });
    const existing = await context.db.one<{ membership: unknown; invoice: unknown }>(`
      SELECT jsonb_build_object('id',s.id,'startDate',s.start_date,'endDate',s.end_date,'status',s.status) AS membership,
        jsonb_build_object('id',i.id,'number',i.number,'totalMinor',i.total_minor,'currency',i.currency,'status',i.status) AS invoice
      FROM forge.memberships s JOIN forge.invoices i ON i.membership_id=s.id
      WHERE s.branch_id=$1 AND s.previous_membership_id=$2
    `, [b.id, previous.id]);
    if (existing) return { status: 201, location: `/members/${m.id}`, body: existing };
    if (!["active", "expired"].includes(previous.status) || previous.cancel_effective_date || await context.db.one(`
      SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status<>'cancelled' AND start_date>$3 LIMIT 1
    `, [b.id, m.id, previous.start_date])) {
      conflict("Only the latest active or expired enrolment without scheduled cancellation can be renewed.", "renewal-not-allowed");
    }
    const earliest = previous.end_date >= today ? addDays(previous.end_date, 1) : today;
    const startDate = input.startDate ? day(input.startDate, "startDate") : earliest;
    if (startDate < earliest) invalid(`Renewal startDate cannot precede ${earliest}.`);
    const result = await createMembership(context, b, m.id, versionId, startDate, today, previous.id);
    renewedMemberId = m.id;
    return { status: 201, location: `/members/${m.id}`, body: result };
  });
  if (renewedMemberId) await syncMemberBiometricsBestEffort(context, renewedMemberId);
  return response;
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

async function freeze(context: Context) {
  const input = await json(context);
  const startDate = day(input.startDate, "startDate");
  const plannedResumeDate = day(input.plannedResumeDate, "plannedResumeDate");
  const reason = string(input.reason, "reason", 300);
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    if (m.status !== "active" || m.cancel_effective_date) conflict("Cannot freeze this enrolment.", "freeze-not-allowed");
    if (startDate < today || startDate > m.end_date || plannedResumeDate <= startDate) invalid("Invalid freeze date range.");
    const p = await context.db.one<{ freeze_allowed: boolean; max_freeze_days: number; branch_max: number }>(`
      SELECT v.freeze_allowed,v.max_freeze_days,coalesce((settings.value->>'maxFreezeDays')::int,30) AS branch_max
      FROM forge.plan_versions v LEFT JOIN forge.settings settings ON settings.branch_id=$2 AND settings.key='policies' WHERE v.id=$1
    `, [m.plan_version_id, b.id]);
    if (!p?.freeze_allowed) throw new Problem(422, "freeze-not-allowed", "Plan version does not allow freezing.");
    const cap = Math.min(p.max_freeze_days, p.branch_max);
    if (daysBetween(startDate, plannedResumeDate) > cap) throw new Problem(422, "freeze-limit-exceeded", `Maximum freeze length is ${cap} days.`);
    if (await context.db.one("SELECT 1 FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status<>'cancelled' AND start_date>$3", [b.id, m.member_id, m.end_date])) {
      conflict("Cannot freeze an enrolment that has a later enrolment.", "freeze-not-allowed");
    }
    const freezes = await context.db.rows<{ status: string; start_date: string }>("SELECT status,start_date FROM forge.freezes WHERE membership_id=$1 AND branch_id=$2", [m.id, b.id]);
    if (freezes.some(item => ["active", "scheduled"].includes(item.status))) conflict("Enrolment already has a pending freeze.", "freeze-conflict");
    if (freezes.filter(item => item.status !== "cancelled" && item.start_date >= addDays(startDate, -364) && item.start_date <= startDate).length >= 2) {
      throw new Problem(422, "freeze-limit-exceeded", "Maximum of two freezes per rolling 365 days.");
    }
    const immediate = startDate === today;
    const data = {
      id: id("frz"), status: immediate ? "active" : "scheduled", startDate, plannedResumeDate,
      remainingDays: immediate ? daysBetween(startDate, m.end_date) + 1 : 0,
    };
    await insert(context.db, "freezes", {
      id: data.id, branch_id: b.id, membership_id: m.id, start_date: startDate, planned_resume_date: plannedResumeDate,
      remaining_days: data.remainingDays, status: data.status, reason, created_by: a.userId, created_at: new Date(),
    });
    if (immediate) await context.db.rows("UPDATE forge.memberships SET status='frozen' WHERE id=$1", [m.id]);
    await event(context, m.id, immediate ? "frozen" : "freeze_scheduled", startDate);
    await audit(context, "membership.freeze", "membership", m.id);
    return { memberId: m.member_id, immediate, response: created(context, `/members/${m.member_id}`, data) };
  });
  if (out.immediate) await syncMemberBiometricsBestEffort(context, out.memberId);
  return out.response;
}

async function resume(context: Context) {
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    const f = await context.db.one<{ id: string; remaining_days: number }>("SELECT id,remaining_days FROM forge.freezes WHERE branch_id=$1 AND membership_id=$2 AND status='active' FOR UPDATE", [b.id, m.id]);
    if (m.status !== "frozen" || !f) conflict("Enrolment does not have an active freeze to resume.");
    const endDate = addDays(today, f.remaining_days - 1);
    await context.db.rows("UPDATE forge.freezes SET status='resumed',resumed_on=$2,new_end_date=$3 WHERE id=$1", [f.id, today, endDate]);
    await context.db.rows("UPDATE forge.memberships SET status='active',end_date=$2 WHERE id=$1", [m.id, endDate]);
    await event(context, m.id, "resumed", today, { oldEndDate: m.end_date, newEndDate: endDate });
    await audit(context, "membership.resumed", "membership", m.id);
    return {
      memberId: m.member_id,
      body: { membership: { id: m.id, status: "active", endDate }, freeze: { id: f.id, status: "resumed", resumedOn: today, newEndDate: endDate } },
    };
  });
  await syncMemberBiometricsBestEffort(context, out.memberId);
  return out.body;
}

async function cancelFreeze(context: Context) {
  const b = await branch(context);
  return context.db.transaction(async () => {
    const m = await lockedMembership(context, b, gymDay(b.timeZone));
    const f = await context.db.one<{ id: string; status: string; start_date: string }>(`
      SELECT id,status,start_date FROM forge.freezes WHERE id=$1 AND membership_id=$2 AND branch_id=$3 FOR UPDATE
    `, [context.params.freezeId, m.id, b.id]);
    if (!f) missing("Freeze not found.");
    if (f.status !== "scheduled") conflict("Only scheduled freezes can be cancelled.");
    await context.db.rows("UPDATE forge.freezes SET status='cancelled' WHERE id=$1", [f.id]);
    await event(context, m.id, "freeze_cancelled", f.start_date);
    await audit(context, "freeze.cancelled", "freeze", f.id);
    return { id: f.id, status: "cancelled" };
  });
}

async function cancelMembership(context: Context) {
  const input = await json(context);
  const b = await branch(context);
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const effective = input.effectiveDate ? day(input.effectiveDate, "effectiveDate") : today;
  const out = await context.db.transaction(async () => {
    const m = await lockedMembership(context, b, today);
    if (["cancelled", "expired"].includes(m.status)) conflict("Enrolment is already terminal.");
    const immediate = effective <= today;
    let endDate = m.end_date;
    if (immediate) {
      const result = await context.db.one<{ end_date: string }>(
        "SELECT forge.cancel_membership($1,$2,$3,now(),$4) AS end_date", [b.id, m.id, effective, a.userId]);
      endDate = result?.end_date ?? endDate;
    } else {
      await context.db.rows("UPDATE forge.memberships SET cancel_effective_date=$2 WHERE id=$1", [m.id, effective]);
      await event(context, m.id, "cancel_scheduled", effective);
    }
    await audit(context, "membership.cancel", "membership", m.id);
    return {
      memberId: m.member_id,
      immediate,
      body: { id: m.id, status: immediate ? "cancelled" : m.status, endDate, cancelEffectiveDate: immediate ? m.cancel_effective_date : effective },
    };
  });
  if (out.immediate) await syncMemberBiometricsBestEffort(context, out.memberId);
  await stopAutopayBestEffort(context, b.id, out.memberId);
  return out.body;
}

export const membershipRoutes: Route[] = [
  { method: "POST", path: "/enrollments", access: desk, handler: enroll },
  { method: "POST", path: "/memberships/{id}/renew", access: desk, handler: renew },
  { method: "POST", path: "/memberships/{id}/freeze", access: desk, handler: freeze },
  { method: "POST", path: "/memberships/{id}/resume", access: desk, handler: resume },
  { method: "POST", path: "/memberships/{id}/freezes/{freezeId}/cancel", access: desk, handler: cancelFreeze },
  { method: "POST", path: "/memberships/{id}/cancel", access: management, handler: cancelMembership },
];
