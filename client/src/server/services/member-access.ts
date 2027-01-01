import type { Context } from "../api/context";
import type { Role } from "../domain/access";
import { gymDay } from "../domain/dates";
import {
  DEFAULT_ACCESS_POLICY,
  evaluateAccess,
  normalizePolicy,
  type AccessDecision,
  type AccessFacts,
  type AccessPolicy,
} from "../domain/access-rules";
import { audit } from "./audit";

/** Branch facts the access engine needs: id and IANA time zone. */
export interface AccessBranch { id: string; timeZone: string }

export const ACCESS_POLICY_KEY = "access_policy";

export async function loadAccessPolicy(context: Context, branchId: string): Promise<{ policy: AccessPolicy; version: number }> {
  const row = await context.db.one<{ value: unknown; version: number }>(
    "SELECT value, version FROM forge.settings WHERE branch_id=$1 AND key=$2",
    [branchId, ACCESS_POLICY_KEY],
  );
  return row ? { policy: normalizePolicy(row.value), version: row.version } : { policy: { ...DEFAULT_ACCESS_POLICY }, version: 0 };
}

interface FactsRow {
  id: string;
  memberStatus: string;
  planStatus: string;
  planStartDate: string | null;
  planEndDate: string | null;
  nextPlanStartDate: string | null;
  oldestUnpaidDueDate: string | null;
  memberWindows: Array<{ weekdays: number[]; startTime: string; endTime: string; label: string | null }>;
  batches: Array<{ weekdays: number[]; startTime: string; durationMinutes: number; label: string | null }>;
  overrides: Array<{ id: string; kind: "allow" | "block"; startsAt: string; endsAt: string | null; createdAt: string; reason: string }>;
}

/** Everything the engine needs for up to ~100 students in one round trip. */
export async function loadAccessFacts(context: Context, branch: AccessBranch, memberIds: string[], now = new Date()): Promise<Map<string, AccessFacts>> {
  if (!memberIds.length) return new Map();
  const today = gymDay(branch.timeZone, now);
  const rows = await context.db.rows<FactsRow>(
    `SELECT m.id,
       m.status AS "memberStatus",
       forge.member_access_status($1, m.id, $3) AS "planStatus",
       plan.start_date::text AS "planStartDate",
       plan.end_date::text AS "planEndDate",
       (SELECT min(s.start_date)::text FROM forge.memberships s
         WHERE s.branch_id=$1 AND s.member_id=m.id AND s.status IN ('scheduled','active') AND s.start_date > $3) AS "nextPlanStartDate",
       (SELECT min(i.due_date)::text FROM forge.invoices i
         WHERE i.branch_id=$1 AND i.member_id=m.id AND i.status IN ('open','partially_paid') AND i.total_minor > 0) AS "oldestUnpaidDueDate",
       coalesce((SELECT json_agg(json_build_object('weekdays', w.weekdays, 'startTime', to_char(w.start_time,'HH24:MI'),
           'endTime', to_char(w.end_time,'HH24:MI'), 'label', w.label) ORDER BY w.created_at)
         FROM forge.access_windows w WHERE w.branch_id=$1 AND w.member_id=m.id), '[]'::json) AS "memberWindows",
       coalesce((SELECT json_agg(json_build_object('weekdays', b.weekdays, 'startTime', to_char(b.start_time,'HH24:MI'),
           'durationMinutes', b.duration_minutes, 'label', b.name))
         FROM forge.batch_members bm JOIN forge.batches b ON b.id=bm.batch_id
         WHERE bm.branch_id=$1 AND bm.member_id=m.id AND bm.left_on IS NULL AND b.status='active'
           AND b.starts_on <= $3 AND (b.ends_on IS NULL OR b.ends_on >= $3)), '[]'::json) AS batches,
       coalesce((SELECT json_agg(json_build_object('id', o.id, 'kind', o.kind, 'startsAt', o.starts_at, 'endsAt', o.ends_at,
           'createdAt', o.created_at, 'reason', o.reason))
         FROM forge.access_overrides o
         WHERE o.branch_id=$1 AND o.member_id=m.id AND o.revoked_at IS NULL AND (o.ends_at IS NULL OR o.ends_at > $4)), '[]'::json) AS overrides
     FROM forge.members m
     LEFT JOIN LATERAL (
       SELECT start_date, end_date FROM forge.memberships
       WHERE branch_id=$1 AND member_id=m.id AND status='active' AND start_date <= $3 AND end_date >= $3
       ORDER BY end_date DESC LIMIT 1
     ) plan ON true
     WHERE m.branch_id=$1 AND m.id = ANY($2::text[])`,
    [branch.id, memberIds, today, now],
  );
  return new Map(rows.map((row) => [row.id, {
    memberStatus: row.memberStatus,
    planStatus: row.planStatus,
    planStartDate: row.planStartDate,
    planEndDate: row.planEndDate,
    nextPlanStartDate: row.nextPlanStartDate,
    oldestUnpaidDueDate: row.oldestUnpaidDueDate,
    memberWindows: row.memberWindows,
    batches: row.batches,
    overrides: row.overrides.map((o) => ({
      id: o.id, kind: o.kind, reason: o.reason,
      startsAt: new Date(o.startsAt), endsAt: o.endsAt ? new Date(o.endsAt) : null, createdAt: new Date(o.createdAt),
    })),
  } satisfies AccessFacts]));
}

export interface EvaluatedMember {
  memberId: string;
  decision: AccessDecision;
  /** What the biometric device should hold (differs from `decision` only in punch_only mode). */
  deviceDecision: AccessDecision;
  changed: boolean;
}

/**
 * Evaluates students, stores the result in member_access_state and returns what changed.
 * Automated changes that matter to staff (fee block, plan end) are audited; routine class
 * time open/close is not, to keep the audit log readable.
 */
export async function evaluateAndStore(
  context: Context,
  branch: AccessBranch,
  policy: AccessPolicy,
  memberIds: string[],
  now = new Date(),
): Promise<EvaluatedMember[]> {
  const unique = [...new Set(memberIds)];
  const facts = await loadAccessFacts(context, branch, unique, now);
  const previous = new Map(
    (await context.db.rows<{ memberId: string; allowed: boolean; code: string }>(
      `SELECT member_id AS "memberId", allowed, code FROM forge.member_access_state WHERE branch_id=$1 AND member_id = ANY($2::text[])`,
      [branch.id, unique],
    )).map((r) => [r.memberId, r]),
  );

  const results: EvaluatedMember[] = [];
  for (const memberId of unique) {
    const f = facts.get(memberId);
    if (!f) continue;
    const decision = evaluateAccess({ now, timeZone: branch.timeZone, policy, facts: f });
    const deviceDecision = policy.deviceMode === "punch_only"
      ? evaluateAccess({ now, timeZone: branch.timeZone, policy, facts: f, ignoreWindows: true })
      : decision;
    const before = previous.get(memberId);
    const changed = !before || before.allowed !== decision.allowed || before.code !== decision.code;
    results.push({ memberId, decision, deviceDecision, changed });
  }

  if (results.length) {
    await context.db.rows(
      `INSERT INTO forge.member_access_state
         (branch_id, member_id, allowed, code, reason, valid_until, next_check_at, evaluated_at, changed_at)
       SELECT $1, r.member_id, r.allowed, r.code, r.reason, r.valid_until, r.next_check_at, $2::timestamptz, CASE WHEN r.changed THEN $2::timestamptz END
       FROM unnest($3::text[], $4::bool[], $5::text[], $6::text[], $7::timestamptz[], $8::timestamptz[], $9::bool[])
         AS r(member_id, allowed, code, reason, valid_until, next_check_at, changed)
       ON CONFLICT (branch_id, member_id) DO UPDATE SET
         allowed=excluded.allowed, code=excluded.code, reason=excluded.reason, valid_until=excluded.valid_until,
         next_check_at=excluded.next_check_at, evaluated_at=excluded.evaluated_at,
         changed_at=coalesce(excluded.changed_at, forge.member_access_state.changed_at)`,
      [
        branch.id, now,
        results.map((r) => r.memberId),
        results.map((r) => r.decision.allowed),
        results.map((r) => r.decision.code),
        results.map((r) => r.decision.reason.slice(0, 300)),
        results.map((r) => r.decision.validUntil),
        results.map((r) => r.decision.nextCheckAt),
        results.map((r) => r.changed),
      ],
    );
  }

  for (const r of results) {
    const before = previous.get(r.memberId);
    if (!r.changed || !before || before.code === "pending") continue;
    if (before.code === "outside_window" || r.decision.code === "outside_window") continue;
    await audit(context, r.decision.allowed ? "access.unblocked" : "access.blocked", "member", r.memberId, {
      from: before.code, to: r.decision.code, reason: r.decision.reason,
    }, context.session ?? { userId: "system:access", role: "system" as Role, branchId: branch.id });
  }
  return results;
}
