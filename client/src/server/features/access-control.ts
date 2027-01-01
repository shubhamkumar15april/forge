import { branch } from "./branches";
import { desk, management, owners, type Role, type Session } from "../domain/access";
import {
  DEVICE_MODES,
  effectiveWindows,
  evaluateAccess,
  normalizePolicy,
  type AccessPolicy,
} from "../domain/access-rules";
import { identify, matchVersion, type Context, type Route } from "../api/context";
import { boolean, choice, instant, integer, json, limit, optional, queryKeys, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { forbidden, invalid, missing, Problem } from "../api/problem";
import { id, safeEqual, signature } from "../platform/crypto";
import { audit } from "../services/audit";
import {
  ACCESS_POLICY_KEY,
  evaluateAndStore,
  loadAccessFacts,
  loadAccessPolicy,
  type AccessBranch,
} from "../services/member-access";
import { runMeetings } from "./meetings";
import { runNotifications } from "./notifications";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Reception may open or close the door for at most this long; managers and owners have no limit. */
const DESK_OVERRIDE_MAX_MS = 24 * 60 * 60 * 1000;
/** Members evaluated and device calls made per scheduler run (Workers Free: 10 ms CPU, 50 subrequests). */
const SCHEDULER_MEMBERS = 40;
const SCHEDULER_PUSHES = 30;

/**
 * Device sync lives in biometrics.ts, which imports members and memberships. Loading it lazily
 * keeps this module free of load-time import cycles.
 */
const devices = () => import("./biometrics");

/** Shared secret between the Worker's Cron Trigger and this route, derived from FORGE_APP_SECRET. */
export function accessSchedulerToken(): string {
  return signature("forge:access-scheduler:v1");
}

async function current(context: Context): Promise<AccessBranch> {
  const b = await branch(context);
  return { id: b.id, timeZone: b.timeZone };
}

async function requireMember(context: Context, branchId: string, memberId: string) {
  const row = await context.db.one<{ id: string; status: string }>(
    "SELECT id, status FROM forge.members WHERE branch_id=$1 AND id=$2",
    [branchId, memberId],
  );
  if (!row) missing("Student not found.");
  return row;
}

// ---------- Policy ----------

async function getPolicy(context: Context) {
  queryKeys(context, []);
  const b = await current(context);
  const { policy, version } = await loadAccessPolicy(context, b.id);
  context.headers.set("ETag", `"${version}"`);
  return { policy, version };
}

function policyInput(input: Record<string, unknown>, base: AccessPolicy): AccessPolicy {
  const next = { ...base };
  if (input.enabled !== undefined) next.enabled = boolean(input.enabled, "enabled");
  if (input.feeBlockEnabled !== undefined) next.feeBlockEnabled = boolean(input.feeBlockEnabled, "feeBlockEnabled");
  if (input.feeOverdueDays !== undefined) next.feeOverdueDays = integer(input.feeOverdueDays, "feeOverdueDays", 0, 90);
  if (input.timeWindowsEnabled !== undefined) next.timeWindowsEnabled = boolean(input.timeWindowsEnabled, "timeWindowsEnabled");
  if (input.earlyEntryMinutes !== undefined) next.earlyEntryMinutes = integer(input.earlyEntryMinutes, "earlyEntryMinutes", 0, 120);
  if (input.lateExitMinutes !== undefined) next.lateExitMinutes = integer(input.lateExitMinutes, "lateExitMinutes", 0, 120);
  if (input.deviceMode !== undefined) next.deviceMode = choice(input.deviceMode, "deviceMode", DEVICE_MODES);
  return normalizePolicy(next);
}

async function putPolicy(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const b = await current(context);
  return context.db.transaction(async () => {
    const existing = await context.db.one<{ value: unknown; version: number }>(
      "SELECT value, version FROM forge.settings WHERE branch_id=$1 AND key=$2 FOR UPDATE",
      [b.id, ACCESS_POLICY_KEY],
    );
    matchVersion(context, existing?.version ?? 0);
    const before = normalizePolicy(existing?.value);
    const policy = policyInput(input, before);
    const saved = await context.db.one<{ version: number }>(
      `INSERT INTO forge.settings (branch_id, key, value, version, updated_by, updated_at)
       VALUES ($1, $2, $3::jsonb, 1, $4, now())
       ON CONFLICT (branch_id, key) DO UPDATE SET value=excluded.value, version=forge.settings.version+1,
         updated_by=excluded.updated_by, updated_at=excluded.updated_at
       RETURNING version`,
      [b.id, ACCESS_POLICY_KEY, JSON.stringify(policy), actor.userId],
    );
    // Every student in the branch is re-checked on the next scheduler run.
    await context.db.rows(
      `INSERT INTO forge.member_access_state (branch_id, member_id, next_check_at)
       SELECT branch_id, id, now() FROM forge.members WHERE branch_id=$1 AND status <> 'anonymized'
       ON CONFLICT (branch_id, member_id) DO UPDATE SET next_check_at = now()`,
      [b.id],
    );
    await audit(context, "access.policy_updated", "branch", b.id, { before, after: policy });
    context.headers.set("ETag", `"${saved!.version}"`);
    return { policy, version: saved!.version };
  });
}

// ---------- Branch status ----------

const COUNTS = `count(s.member_id)::int AS "total",
  count(*) FILTER (WHERE s.allowed)::int AS "allowed",
  count(*) FILTER (WHERE NOT s.allowed AND s.code <> 'pending')::int AS "blocked",
  count(*) FILTER (WHERE s.code='fee_overdue')::int AS "feeOverdue",
  count(*) FILTER (WHERE s.code='manual_block')::int AS "manualBlock",
  count(*) FILTER (WHERE s.code='manual_allow')::int AS "manualAllow",
  count(*) FILTER (WHERE s.code='outside_window')::int AS "outsideWindow",
  count(*) FILTER (WHERE s.code='no_active_plan')::int AS "noActivePlan",
  count(*) FILTER (WHERE s.code='pending' OR s.next_check_at <= now())::int AS "waiting",
  max(s.evaluated_at) AS "lastCheckedAt"`;

async function getSummary(context: Context) {
  queryKeys(context, []);
  const b = await current(context);
  const counts = await context.db.one(
    `SELECT ${COUNTS} FROM forge.member_access_state s
     JOIN forge.members m ON m.id=s.member_id AND m.status <> 'anonymized'
     WHERE s.branch_id=$1`,
    [b.id],
  );
  const devices = await context.db.one<{ devices: number; syncFailures: number }>(
    `SELECT (SELECT count(*)::int FROM forge.biometric_devices WHERE branch_id=$1 AND revoked_at IS NULL) AS devices,
       (SELECT count(*)::int FROM forge.biometric_member_mappings WHERE branch_id=$1 AND sync_status='failed') AS "syncFailures"`,
    [b.id],
  );
  const { policy } = await loadAccessPolicy(context, b.id);
  return { policy, counts, ...devices };
}

async function getBranches(context: Context) {
  queryKeys(context, []);
  const actor = identify(context);
  const items = await context.db.rows(
    `SELECT b.id, b.name, b.time_zone AS "timeZone", b.id = $2 AS "isCurrent",
       coalesce((ps.value->>'enabled')::boolean, false) AS "rulesEnabled",
       counts.*,
       (SELECT count(*)::int FROM forge.biometric_devices d WHERE d.branch_id=b.id AND d.revoked_at IS NULL) AS devices,
       (SELECT count(*)::int FROM forge.biometric_member_mappings mp WHERE mp.branch_id=b.id AND mp.sync_status='failed') AS "syncFailures"
     FROM forge.branches b
     JOIN forge.user_branches ub ON ub.branch_id=b.id AND ub.user_id=$1
     LEFT JOIN forge.settings ps ON ps.branch_id=b.id AND ps.key='access_policy'
     CROSS JOIN LATERAL (
       SELECT ${COUNTS} FROM forge.member_access_state s
       JOIN forge.members m ON m.id=s.member_id AND m.status <> 'anonymized'
       WHERE s.branch_id=b.id
     ) counts
     ORDER BY b.is_default DESC, b.name`,
    [actor.userId, actor.branchId],
  );
  return { items };
}

// ---------- Students ----------

async function listMembers(context: Context) {
  queryKeys(context, ["status", "code", "q", "cursor", "limit"]);
  const b = await current(context);
  const status = context.query.get("status") ? choice(context.query.get("status"), "status", ["all", "allowed", "blocked"] as const) : "all";
  const code = optional(context.query.get("code"), "code", 32);
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context, 50, 100);
  const filter = JSON.stringify(["access-members", status, code, q]);
  const cursor = decodeKeysetCursor<{ name: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ id: string; sortName: string }>(
    `SELECT m.id, m.member_code AS "memberCode", trim(m.first_name || ' ' || m.last_name) AS "name",
       lower(m.first_name || ' ' || m.last_name) AS "sortName",
       s.allowed, s.code, s.reason, s.valid_until AS "validUntil", s.next_check_at AS "nextCheckAt",
       s.evaluated_at AS "evaluatedAt", s.changed_at AS "changedAt"
     FROM forge.member_access_state s
     JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
     WHERE s.branch_id=$1 AND m.status <> 'anonymized'
       AND ($2 = 'all' OR ($2 = 'allowed' AND s.allowed) OR ($2 = 'blocked' AND NOT s.allowed))
       AND ($3::text IS NULL OR s.code = $3)
       AND ($4::text IS NULL OR m.search_text ILIKE $4)
       AND ($5::text IS NULL OR (lower(m.first_name || ' ' || m.last_name), m.id) > ($5, $6))
     ORDER BY lower(m.first_name || ' ' || m.last_name), m.id
     LIMIT $7`,
    [b.id, status, code, q, cursor?.name ?? null, cursor?.id ?? "", pageSize + 1],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (last) => ({ name: last.sortName, id: last.id }));
  for (const item of page.items) delete (item as { sortName?: string }).sortName;
  return { items: page.items, nextCursor: page.nextCursor };
}

async function memberDetail(context: Context, b: AccessBranch, memberId: string) {
  await requireMember(context, b.id, memberId);
  const { policy } = await loadAccessPolicy(context, b.id);
  const now = new Date();
  const facts = (await loadAccessFacts(context, b, [memberId], now)).get(memberId)!;
  const live = evaluateAccess({ now, timeZone: b.timeZone, policy, facts });
  const state = await context.db.one(
    `SELECT allowed, code, reason, valid_until AS "validUntil", next_check_at AS "nextCheckAt",
       evaluated_at AS "evaluatedAt", changed_at AS "changedAt"
     FROM forge.member_access_state WHERE branch_id=$1 AND member_id=$2`,
    [b.id, memberId],
  );
  const windows = await context.db.rows(
    `SELECT id, label, weekdays, to_char(start_time,'HH24:MI') AS "startTime", to_char(end_time,'HH24:MI') AS "endTime"
     FROM forge.access_windows WHERE branch_id=$1 AND member_id=$2 ORDER BY created_at`,
    [b.id, memberId],
  );
  const overrides = await context.db.rows(
    `SELECT o.id, o.kind, o.reason, o.starts_at AS "startsAt", o.ends_at AS "endsAt", o.created_at AS "createdAt",
       o.revoked_at AS "revokedAt", coalesce(u.display_name, o.created_by) AS "createdBy"
     FROM forge.access_overrides o LEFT JOIN forge.users u ON u.id=o.created_by
     WHERE o.branch_id=$1 AND o.member_id=$2
     ORDER BY o.created_at DESC LIMIT 10`,
    [b.id, memberId],
  );
  const devices = await context.db.rows(
    `SELECT mp.id, mp.device_serial AS "deviceSerial", d.device_name AS "deviceName", mp.external_user_id AS "externalUserId",
       mp.sync_status AS "syncStatus", mp.access_from AS "accessFrom", mp.access_to AS "accessTo",
       mp.last_synced_at AS "lastSyncedAt", mp.last_error AS "lastError"
     FROM forge.biometric_member_mappings mp
     LEFT JOIN forge.biometric_devices d ON d.branch_id=mp.branch_id AND d.serial_number=mp.device_serial
     WHERE mp.branch_id=$1 AND mp.member_id=$2 ORDER BY mp.device_serial`,
    [b.id, memberId],
  );
  return {
    memberId,
    policy,
    state: state ?? null,
    live: {
      allowed: live.allowed, code: live.code, reason: live.reason, validUntil: live.validUntil,
      nextCheckAt: live.nextCheckAt, deviceFrom: live.device?.from ?? null, deviceTo: live.device?.to ?? null,
    },
    facts: {
      planStatus: facts.planStatus, planEndDate: facts.planEndDate, oldestUnpaidDueDate: facts.oldestUnpaidDueDate,
      batches: facts.batches,
    },
    windowSource: windows.length ? "student" : facts.batches.length ? "batch" : "none",
    effectiveWindows: effectiveWindows(facts, policy),
    windows,
    overrides,
    devices,
  };
}

async function getMember(context: Context) {
  queryKeys(context, []);
  const b = await current(context);
  return memberDetail(context, b, string(context.params.id, "id", 64));
}

async function checkMember(context: Context) {
  const b = await current(context);
  const memberId = string(context.params.id, "id", 64);
  await requireMember(context, b.id, memberId);
  const { policy } = await loadAccessPolicy(context, b.id);
  const evaluated = await evaluateAndStore(context, b, policy, [memberId]);
  const sync = await (await devices()).syncDecisionsToDevices(context, b, policy, evaluated, { force: true });
  await audit(context, "access.checked", "member", memberId, { pushed: sync.pushed, failed: sync.failed });
  return { ...(await memberDetail(context, b, memberId)), sync: { pushed: sync.pushed, failed: sync.failed } };
}

function windowsInput(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 14) invalid("windows must be a list of at most 14 time ranges.");
  return raw.map((item, index) => {
    if (!item || typeof item !== "object") invalid(`windows[${index}] must be an object.`);
    const w = item as Record<string, unknown>;
    if (!Array.isArray(w.weekdays) || !w.weekdays.length) invalid(`windows[${index}].weekdays needs at least one day.`);
    const weekdays = [...new Set((w.weekdays as unknown[]).map((d) => integer(d, `windows[${index}].weekdays`, 1, 7)))].sort();
    const startTime = string(w.startTime, `windows[${index}].startTime`, 5);
    const endTime = string(w.endTime, `windows[${index}].endTime`, 5);
    if (!TIME.test(startTime) || !TIME.test(endTime)) invalid(`windows[${index}] times must be HH:MM.`);
    if (endTime <= startTime) invalid(`windows[${index}] must end after it starts (same day).`);
    return { weekdays, startTime, endTime, label: optional(w.label, `windows[${index}].label`, 80) };
  });
}

async function putWindows(context: Context) {
  const actor = identify(context);
  const b = await current(context);
  const memberId = string(context.params.id, "id", 64);
  const input = await json(context);
  const windows = windowsInput(input.windows);
  await context.db.transaction(async () => {
    await requireMember(context, b.id, memberId);
    await context.db.rows("DELETE FROM forge.access_windows WHERE branch_id=$1 AND member_id=$2", [b.id, memberId]);
    for (const w of windows) {
      await context.db.rows(
        `INSERT INTO forge.access_windows (id, branch_id, member_id, label, weekdays, start_time, end_time, created_by)
         VALUES ($1, $2, $3, $4, $5::smallint[], $6::time, $7::time, $8)`,
        [id("aw"), b.id, memberId, w.label, w.weekdays, w.startTime, w.endTime, actor.userId],
      );
    }
    await audit(context, "access.windows_updated", "member", memberId, { windows });
  });
  await (await devices()).refreshMemberAccessBestEffort(context, b, memberId);
  return memberDetail(context, b, memberId);
}

async function createOverride(context: Context) {
  const actor = identify(context);
  const b = await current(context);
  const memberId = string(context.params.id, "id", 64);
  const input = await json(context);
  const kind = choice(input.kind, "kind", ["allow", "block"] as const);
  const reason = string(input.reason, "reason", 300);
  const now = new Date();
  const startsAt = input.startsAt ? new Date(instant(input.startsAt, "startsAt")) : now;
  const endsAt = input.endsAt ? new Date(instant(input.endsAt, "endsAt")) : null;
  if (endsAt && endsAt <= startsAt) invalid("endsAt must be after startsAt.");
  if (endsAt && endsAt <= now) invalid("endsAt must be in the future.");
  if (startsAt.getTime() > now.getTime() + 366 * 86_400_000) invalid("startsAt must be within a year.");
  if (actor.role === "reception" && (!endsAt || endsAt.getTime() - startsAt.getTime() > DESK_OVERRIDE_MAX_MS)) {
    forbidden("Front desk can allow or block a student for up to 24 hours. Ask a branch admin for longer.");
  }
  const overrideId = id("ao");
  await context.db.transaction(async () => {
    const m = await requireMember(context, b.id, memberId);
    if (m.status === "anonymized") invalid("This student's data has been erased.");
    await context.db.rows(
      `INSERT INTO forge.access_overrides (id, branch_id, member_id, kind, reason, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [overrideId, b.id, memberId, kind, reason, startsAt, endsAt, actor.userId],
    );
    await audit(context, kind === "allow" ? "access.override_allow" : "access.override_block", "member", memberId, {
      overrideId, reason, startsAt, endsAt,
    });
  });
  await (await devices()).refreshMemberAccessBestEffort(context, b, memberId);
  context.headers.set("Location", `/api/v1/access/members/${memberId}`);
  return context.respond(await memberDetail(context, b, memberId), 201);
}

async function revokeOverride(context: Context) {
  const actor = identify(context);
  const b = await current(context);
  const overrideId = string(context.params.id, "id", 64);
  const input = await json(context).catch(() => ({} as Record<string, unknown>));
  const note = optional(input.reason, "reason", 300);
  const row = await context.db.transaction(async () => {
    const o = await context.db.one<{ member_id: string; kind: string; created_by: string; revoked_at: Date | null }>(
      "SELECT member_id, kind, created_by, revoked_at FROM forge.access_overrides WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [overrideId, b.id],
    );
    if (!o) missing("Override not found.");
    if (o.revoked_at) return o;
    await context.db.rows(
      "UPDATE forge.access_overrides SET revoked_at=now(), revoked_by=$3 WHERE id=$1 AND branch_id=$2",
      [overrideId, b.id, actor.userId],
    );
    await audit(context, "access.override_revoked", "member", o.member_id, { overrideId, kind: o.kind, note });
    return o;
  });
  await (await devices()).refreshMemberAccessBestEffort(context, b, row.member_id);
  return memberDetail(context, b, row.member_id);
}

async function listOverrides(context: Context) {
  queryKeys(context, []);
  const b = await current(context);
  const items = await context.db.rows(
    `SELECT o.id, o.member_id AS "memberId", m.member_code AS "memberCode", trim(m.first_name || ' ' || m.last_name) AS "memberName",
       o.kind, o.reason, o.starts_at AS "startsAt", o.ends_at AS "endsAt", o.created_at AS "createdAt",
       coalesce(u.display_name, o.created_by) AS "createdBy"
     FROM forge.access_overrides o
     JOIN forge.members m ON m.id=o.member_id AND m.branch_id=o.branch_id
     LEFT JOIN forge.users u ON u.id=o.created_by
     WHERE o.branch_id=$1 AND o.revoked_at IS NULL AND (o.ends_at IS NULL OR o.ends_at > now())
     ORDER BY o.created_at DESC LIMIT 100`,
    [b.id],
  );
  return { items };
}

// ---------- Scheduler (Cloudflare Cron Trigger) ----------

async function runScheduler(context: Context) {
  let expected: string;
  try {
    expected = `Bearer ${accessSchedulerToken()}`;
  } catch {
    throw new Problem(503, "scheduler-not-configured", "FORGE_APP_SECRET is not set.");
  }
  if (!safeEqual(context.request.headers.get("authorization") ?? "", expected)) {
    throw new Problem(401, "unauthenticated", "Scheduler authentication failed.");
  }
  const due = await context.db.rows<{ branchId: string; memberId: string; timeZone: string }>(
    `SELECT s.branch_id AS "branchId", s.member_id AS "memberId", b.time_zone AS "timeZone"
     FROM forge.member_access_state s JOIN forge.branches b ON b.id=s.branch_id
     WHERE s.next_check_at <= now()
     ORDER BY s.next_check_at LIMIT $1`,
    [SCHEDULER_MEMBERS],
  );
  const byBranch = new Map<string, { ref: AccessBranch; members: string[] }>();
  for (const row of due) {
    const entry = byBranch.get(row.branchId) ?? { ref: { id: row.branchId, timeZone: row.timeZone }, members: [] };
    entry.members.push(row.memberId);
    byBranch.set(row.branchId, entry);
  }
  const totals = { checked: 0, changed: 0, pushed: 0, failed: 0, deferred: 0 };
  for (const { ref, members } of byBranch.values()) {
    context.session = systemSession(ref.id);
    const { policy } = await loadAccessPolicy(context, ref.id);
    const evaluated = await evaluateAndStore(context, ref, policy, members);
    const sync = await (await devices()).syncDecisionsToDevices(context, ref, policy, evaluated, {
      maxPushes: Math.max(0, SCHEDULER_PUSHES - totals.pushed - totals.failed),
    });
    totals.checked += evaluated.length;
    totals.changed += evaluated.filter((e) => e.changed).length;
    totals.pushed += sync.pushed;
    totals.failed += sync.failed;
    totals.deferred += sync.deferred;
  }
  context.session = null;
  // Each is its own step: a problem with alerts or live classes must never stop door updates, or the other way round.
  // Class reminders first, so the alerts step can send them in this run.
  const meetings = await runMeetings(context).catch((error: unknown) => {
    console.error("Live class run failed", { code: (error as { code?: unknown } | null)?.code ?? "unknown" });
    return null;
  });
  const notifications = await runNotifications(context).catch((error: unknown) => {
    console.error("Notification run failed", { code: (error as { code?: unknown } | null)?.code ?? "unknown" });
    return null;
  });
  return { ...totals, notifications, meetings };
}

function systemSession(branchId: string): Session {
  return {
    id: "system", userId: "system:access-scheduler", role: "system" as Role, branchId, branchName: "",
    displayName: "Access scheduler", email: "", expiresAt: new Date(Date.now() + 60_000), mustChangePassword: false,
    memberId: null, trainerId: null, authUserId: "", authSessionId: "", sectionAccess: null,
  };
}

export const accessControlRoutes: Route[] = [
  { method: "GET", path: "/access/policy", access: desk, handler: getPolicy },
  { method: "PUT", path: "/access/policy", access: management, handler: putPolicy },
  { method: "GET", path: "/access/summary", access: desk, handler: getSummary },
  { method: "GET", path: "/access/branches", access: owners, handler: getBranches },
  { method: "GET", path: "/access/members", access: desk, handler: listMembers },
  { method: "GET", path: "/access/members/{id}", access: desk, handler: getMember },
  { method: "POST", path: "/access/members/{id}/check", access: desk, handler: checkMember },
  { method: "PUT", path: "/access/members/{id}/windows", access: management, handler: putWindows },
  { method: "POST", path: "/access/members/{id}/overrides", access: desk, handler: createOverride },
  { method: "GET", path: "/access/overrides", access: desk, handler: listOverrides },
  { method: "POST", path: "/access/overrides/{id}/revoke", access: desk, handler: revokeOverride },
  { method: "POST", path: "/webhooks/access-scheduler", access: "public", handler: runScheduler },
];
