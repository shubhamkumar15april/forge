import { addDays, branchLocalToUtc, formatBranchLocalDateTime, gymDay } from "./dates";

/**
 * Phase 1 access engine. One pure function decides whether a student may enter right now,
 * why, when the answer can next change, and what validity window to program on the
 * biometric device. Everything it needs is passed in, so it is cheap to test and to run
 * for many students from one database read.
 */

export const DEVICE_MODES = ["validity", "delete", "punch_only"] as const;
export type DeviceMode = (typeof DEVICE_MODES)[number];

export interface AccessPolicy {
  /** Master switch for the fee and time-window rules. Manual overrides and plan dates always apply. */
  enabled: boolean;
  feeBlockEnabled: boolean;
  /** Block when the oldest unpaid fee is more than this many days past its due date. */
  feeOverdueDays: number;
  timeWindowsEnabled: boolean;
  /** Let students in this many minutes before their batch starts. */
  earlyEntryMinutes: number;
  /** Keep the door open this many minutes after their batch ends. */
  lateExitMinutes: number;
  /**
   * validity: program a from/to window on the device (keeps fingerprints and faces).
   * delete: remove the user from the device when blocked and add them back when allowed.
   * punch_only: the device only follows plan dates and fee blocks; time windows are checked when punches are read.
   */
  deviceMode: DeviceMode;
}

export const DEFAULT_ACCESS_POLICY: AccessPolicy = {
  enabled: false,
  feeBlockEnabled: true,
  feeOverdueDays: 7,
  timeWindowsEnabled: false,
  earlyEntryMinutes: 15,
  lateExitMinutes: 15,
  // Same as Forge before Phase 1: remove blocked students from the device. Switch to "validity"
  // once TimeWatch confirms the device honours AccesstimeFrom/AccesstimeTo.
  deviceMode: "delete",
};

export const ACCESS_CODES = [
  "allowed",
  "manual_allow",
  "manual_block",
  "member_inactive",
  "no_active_plan",
  "fee_overdue",
  "outside_window",
] as const;
export type AccessCode = (typeof ACCESS_CODES)[number];

/**
 * When a plan's fee falls due: the day the plan starts, or the day it is invoiced for a
 * backdated start. The fee rule's "days after the due date" is then the only grace period.
 */
export function planFeeDueDate(startDate: string, today: string): string {
  return startDate > today ? startDate : today;
}

export interface WeeklyWindow {
  /** ISO weekdays, 1 = Monday … 7 = Sunday. */
  weekdays: number[];
  /** "HH:MM" branch-local. */
  startTime: string;
  endTime: string;
  label: string | null;
}

export interface BatchSchedule {
  weekdays: number[];
  startTime: string;
  durationMinutes: number;
  label: string | null;
}

export interface AccessOverride {
  id: string;
  kind: "allow" | "block";
  startsAt: Date;
  endsAt: Date | null;
  createdAt: Date;
  reason: string;
}

export interface AccessFacts {
  memberStatus: string;
  /** Result of forge.member_access_status for today: active, frozen, scheduled, expired, none, anonymized. */
  planStatus: string;
  planStartDate: string | null;
  planEndDate: string | null;
  nextPlanStartDate: string | null;
  oldestUnpaidDueDate: string | null;
  memberWindows: WeeklyWindow[];
  batches: BatchSchedule[];
  overrides: AccessOverride[];
}

export interface AccessDecision {
  allowed: boolean;
  code: AccessCode;
  reason: string;
  overrideId: string | null;
  /** When an allowed student stops being allowed if nothing else changes (null = open-ended). */
  validUntil: Date | null;
  /** When the scheduler should look at this student again. */
  nextCheckAt: Date;
  /** What to program on the device: open from..to, or null to keep the student out. */
  device: { from: Date; to: Date } | null;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const OPEN_ENDED_DEVICE_DAYS = 366;

export function normalizePolicy(raw: unknown): AccessPolicy {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const int = (key: keyof AccessPolicy, min: number, max: number) => {
    const v = value[key];
    return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : (DEFAULT_ACCESS_POLICY[key] as number);
  };
  const bool = (key: keyof AccessPolicy) => (typeof value[key] === "boolean" ? (value[key] as boolean) : (DEFAULT_ACCESS_POLICY[key] as boolean));
  return {
    enabled: bool("enabled"),
    feeBlockEnabled: bool("feeBlockEnabled"),
    feeOverdueDays: int("feeOverdueDays", 0, 90),
    timeWindowsEnabled: bool("timeWindowsEnabled"),
    earlyEntryMinutes: int("earlyEntryMinutes", 0, 120),
    lateExitMinutes: int("lateExitMinutes", 0, 120),
    deviceMode: DEVICE_MODES.includes(value.deviceMode as DeviceMode) ? (value.deviceMode as DeviceMode) : DEFAULT_ACCESS_POLICY.deviceMode,
  };
}

function minutesOf(time: string): number {
  const [h = "0", m = "0"] = time.split(":");
  return Number(h) * 60 + Number(m);
}

function timeOf(minutes: number): string {
  const clamped = Math.max(0, Math.min(minutes, 24 * 60 - 1));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}:00`;
}

function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** The windows that apply: the student's own, else their batches with entry/exit margins. */
export function effectiveWindows(facts: AccessFacts, policy: AccessPolicy): WeeklyWindow[] {
  if (facts.memberWindows.length) return facts.memberWindows;
  return facts.batches.map((b) => {
    const start = minutesOf(b.startTime) - policy.earlyEntryMinutes;
    const end = minutesOf(b.startTime) + b.durationMinutes + policy.lateExitMinutes;
    return { weekdays: b.weekdays, startTime: timeOf(start).slice(0, 5), endTime: timeOf(end).slice(0, 5), label: b.label };
  });
}

/** Concrete, merged intervals for the windows from yesterday to `days` days ahead. */
export function windowIntervals(windows: WeeklyWindow[], timeZone: string, now: Date, days = 8): Array<{ from: Date; to: Date }> {
  const today = gymDay(timeZone, now);
  const raw: Array<{ from: Date; to: Date }> = [];
  for (let offset = -1; offset <= days; offset += 1) {
    const date = addDays(today, offset);
    const weekday = isoWeekday(date);
    for (const w of windows) {
      if (!w.weekdays.includes(weekday)) continue;
      const from = branchLocalToUtc(timeZone, date, timeOf(minutesOf(w.startTime)));
      const to = branchLocalToUtc(timeZone, date, timeOf(minutesOf(w.endTime)));
      if (to > from) raw.push({ from, to });
    }
  }
  raw.sort((a, b) => a.from.getTime() - b.from.getTime());
  const merged: Array<{ from: Date; to: Date }> = [];
  for (const item of raw) {
    const last = merged.at(-1);
    if (last && item.from.getTime() <= last.to.getTime()) {
      if (item.to > last.to) last.to = item.to;
    } else {
      merged.push({ ...item });
    }
  }
  return merged;
}

function earliest(...dates: Array<Date | null | undefined>): Date | null {
  let best: Date | null = null;
  for (const d of dates) if (d && (!best || d < best)) best = d;
  return best;
}

function dayStart(timeZone: string, date: string): Date {
  return branchLocalToUtc(timeZone, date, "00:00:00");
}

interface Context { now: Date; timeZone: string; policy: AccessPolicy; facts: AccessFacts }

/** Rules that do not depend on time windows. Returns a block, or null when the student may enter. */
function baseBlock(ctx: Context): { code: AccessCode; reason: string } | null {
  const { facts, policy, now, timeZone } = ctx;
  if (facts.memberStatus !== "active") {
    return { code: "member_inactive", reason: `Student is ${facts.memberStatus}.` };
  }
  if (facts.planStatus !== "active") {
    const label: Record<string, string> = {
      frozen: "Fee plan is on hold (frozen).",
      scheduled: "Fee plan has not started yet.",
      expired: "Fee plan has ended.",
      none: "No fee plan.",
    };
    return { code: "no_active_plan", reason: label[facts.planStatus] ?? `Fee plan is ${facts.planStatus}.` };
  }
  if (policy.enabled && policy.feeBlockEnabled && facts.oldestUnpaidDueDate) {
    const blockFrom = addDays(facts.oldestUnpaidDueDate, policy.feeOverdueDays + 1);
    if (gymDay(timeZone, now) >= blockFrom) {
      return {
        code: "fee_overdue",
        reason: `Fee due on ${facts.oldestUnpaidDueDate} is unpaid for more than ${policy.feeOverdueDays} day${policy.feeOverdueDays === 1 ? "" : "s"}.`,
      };
    }
  }
  return null;
}

/** For an allowed student with an unpaid fee: when the door will block them, so staff do not read "allowed" as "paid". */
function unpaidNote(ctx: Context): string {
  const { facts, policy } = ctx;
  if (!facts.oldestUnpaidDueDate) return "";
  if (!(policy.enabled && policy.feeBlockEnabled)) return ` Fee due on ${facts.oldestUnpaidDueDate} is unpaid.`;
  return ` Fee due on ${facts.oldestUnpaidDueDate} is unpaid; blocks from ${addDays(facts.oldestUnpaidDueDate, policy.feeOverdueDays + 1)}.`;
}

/** When the base rules could next turn an allowed student away (plan end, fee deadline). */
function baseLimit(ctx: Context): Date | null {
  const { facts, policy, timeZone } = ctx;
  const planEnd = facts.planEndDate ? dayStart(timeZone, addDays(facts.planEndDate, 1)) : null;
  const feeDeadline =
    policy.enabled && policy.feeBlockEnabled && facts.oldestUnpaidDueDate
      ? dayStart(timeZone, addDays(facts.oldestUnpaidDueDate, policy.feeOverdueDays + 1))
      : null;
  return earliest(planEnd, feeDeadline);
}

function activeOverride(overrides: AccessOverride[], now: Date): AccessOverride | null {
  const live = overrides.filter((o) => o.startsAt <= now && (!o.endsAt || o.endsAt > now));
  live.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return live[0] ?? null;
}

export function evaluateAccess(input: {
  now: Date;
  timeZone: string;
  policy: AccessPolicy;
  facts: AccessFacts;
  /** Ignore time windows (used for the device in punch_only mode). */
  ignoreWindows?: boolean;
}): AccessDecision {
  const { now, timeZone, policy, facts } = input;
  const ctx: Context = { now, timeZone, policy, facts };
  const useWindows = policy.enabled && policy.timeWindowsEnabled && !input.ignoreWindows;
  const windows = useWindows ? effectiveWindows(facts, policy) : [];
  const intervals = windows.length ? windowIntervals(windows, timeZone, now) : [];
  const current = intervals.find((i) => i.from <= now && i.to > now) ?? null;
  const upcoming = intervals.find((i) => i.from > now) ?? null;

  // Every moment the answer could change.
  const overrideEdges = facts.overrides.flatMap((o) => [o.startsAt, o.endsAt]).filter((d): d is Date => Boolean(d && d > now));
  const planStart = facts.nextPlanStartDate ? dayStart(timeZone, facts.nextPlanStartDate) : null;
  const future = (d: Date | null | undefined) => (d && d > now ? d : null);
  const nextCheckAt = earliest(
    ...overrideEdges,
    future(planStart),
    future(baseLimit(ctx)),
    future(current?.to),
    future(upcoming?.from),
    new Date(now.getTime() + DAY),
  )!;
  const nextBlockOverride = facts.overrides
    .filter((o) => o.kind === "block" && o.startsAt > now)
    .map((o) => o.startsAt)
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  const override = activeOverride(facts.overrides, now);
  if (override?.kind === "block") {
    return {
      allowed: false, code: "manual_block", reason: `Blocked by staff: ${override.reason}`, overrideId: override.id,
      validUntil: null, nextCheckAt, device: null,
    };
  }
  if (override?.kind === "allow" && facts.memberStatus === "active") {
    const validUntil = earliest(override.endsAt, nextBlockOverride);
    return {
      allowed: true, code: "manual_allow", reason: `Allowed by staff: ${override.reason}`, overrideId: override.id,
      validUntil, nextCheckAt,
      device: { from: new Date(now.getTime() - MINUTE), to: validUntil ?? new Date(now.getTime() + OPEN_ENDED_DEVICE_DAYS * DAY) },
    };
  }

  const block = baseBlock(ctx);
  if (block) {
    return { allowed: false, ...block, overrideId: null, validUntil: null, nextCheckAt, device: null };
  }

  const limit = earliest(baseLimit(ctx), nextBlockOverride);
  const planFrom = facts.planStartDate ? dayStart(timeZone, facts.planStartDate) : new Date(now.getTime() - MINUTE);

  if (!windows.length) {
    return {
      allowed: true, code: "allowed",
      reason: facts.oldestUnpaidDueDate ? `Fee plan active.${unpaidNote(ctx)}` : "Fee plan active and fees up to date.", overrideId: null,
      validUntil: limit, nextCheckAt,
      device: { from: planFrom, to: limit ?? new Date(now.getTime() + OPEN_ENDED_DEVICE_DAYS * DAY) },
    };
  }

  if (current) {
    const validUntil = earliest(current.to, limit)!;
    return {
      allowed: true, code: "allowed", reason: `Inside allowed class time.${unpaidNote(ctx)}`, overrideId: null,
      validUntil, nextCheckAt, device: { from: current.from, to: validUntil },
    };
  }

  // Outside the window: arm the device for the next window if the student will still be allowed then.
  let device: AccessDecision["device"] = null;
  if (upcoming) {
    const later = evaluateAccess({ ...input, now: new Date(upcoming.from.getTime() + 1000) });
    if (later.allowed && later.code === "allowed" && later.device) device = { from: upcoming.from, to: later.device.to };
  }
  const nextLabel = upcoming ? ` Next allowed from ${formatBranchLocalDateTime(timeZone, upcoming.from).slice(0, 16)}.` : "";
  return {
    allowed: false, code: "outside_window", reason: `Outside allowed class time.${nextLabel}`, overrideId: null,
    validUntil: null, nextCheckAt, device,
  };
}

/** True when the device already holds this window (to the minute), so no push is needed. */
export function sameDeviceWindow(
  desired: { from: Date; to: Date } | null,
  stored: { from: Date | null; to: Date | null; status: string },
  now: Date,
): boolean {
  const minute = (d: Date | null) => (d ? Math.floor(d.getTime() / MINUTE) : null);
  if (!desired) {
    if (stored.status === "suspended") return true;
    // An expired validity on the device already keeps the student out.
    return stored.status === "synced" && stored.to !== null && stored.to <= now;
  }
  return stored.status === "synced" && minute(stored.from) === minute(desired.from) && minute(stored.to) === minute(desired.to);
}
