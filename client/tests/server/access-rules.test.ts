// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import {
  DEFAULT_ACCESS_POLICY,
  evaluateAccess,
  normalizePolicy,
  planFeeDueDate,
  sameDeviceWindow,
  type AccessFacts,
  type AccessPolicy,
} from "@/server/domain/access-rules";
import { classifyBiometricPunch } from "@/server/platform/biometric-punches";
import { evaluateAndStore } from "@/server/services/member-access";
import type { Context } from "@/server/api/context";

const TZ = "Asia/Kolkata";
// Wednesday 2026-12-16, times in IST (UTC+05:30).
const at = (local: string) => new Date(`${local}+05:30`);

const policy: AccessPolicy = { ...DEFAULT_ACCESS_POLICY, enabled: true, feeOverdueDays: 7, timeWindowsEnabled: true, deviceMode: "validity" };

function facts(over: Partial<AccessFacts> = {}): AccessFacts {
  return {
    memberStatus: "active",
    planStatus: "active",
    planStartDate: "2026-12-01",
    planEndDate: "2026-12-31",
    nextPlanStartDate: null,
    oldestUnpaidDueDate: null,
    memberWindows: [],
    // Mon/Wed/Fri 17:00 for 60 minutes.
    batches: [{ weekdays: [1, 3, 5], startTime: "17:00", durationMinutes: 60, label: "Kathak Juniors" }],
    overrides: [],
    ...over,
  };
}

describe("access engine", () => {
  it("allows inside the batch time plus entry margins and stops at the window end", () => {
    const d = evaluateAccess({ now: at("2026-12-16T16:50:00"), timeZone: TZ, policy, facts: facts() });
    expect(d.allowed).toBe(true);
    expect(d.code).toBe("allowed");
    expect(d.validUntil?.toISOString()).toBe(at("2026-12-16T18:15:00").toISOString());
    expect(d.nextCheckAt.toISOString()).toBe(at("2026-12-16T18:15:00").toISOString());
    expect(d.device?.from.toISOString()).toBe(at("2026-12-16T16:45:00").toISOString());
  });

  it("blocks outside class time and arms the device for the next class", () => {
    const d = evaluateAccess({ now: at("2026-12-16T19:00:00"), timeZone: TZ, policy, facts: facts() });
    expect(d.allowed).toBe(false);
    expect(d.code).toBe("outside_window");
    // Next class is Friday 2026-12-18 17:00, opened 16:45 to 18:15.
    expect(d.device?.from.toISOString()).toBe(at("2026-12-18T16:45:00").toISOString());
    expect(d.device?.to.toISOString()).toBe(at("2026-12-18T18:15:00").toISOString());
    // Re-checked at least once a day even when nothing is due.
    expect(d.nextCheckAt.toISOString()).toBe(at("2026-12-17T19:00:00").toISOString());
  });

  it("uses a student's own windows instead of their batch", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T10:30:00"), timeZone: TZ, policy,
      facts: facts({ memberWindows: [{ weekdays: [3], startTime: "10:00", endTime: "11:00", label: null }] }),
    });
    expect(d.allowed).toBe(true);
  });

  it("ignores time windows when the rule is off", () => {
    const d = evaluateAccess({ now: at("2026-12-16T09:00:00"), timeZone: TZ, policy: { ...policy, timeWindowsEnabled: false }, facts: facts() });
    expect(d.allowed).toBe(true);
    // Device stays open until the plan ends.
    expect(d.device?.to.toISOString()).toBe(at("2027-01-01T00:00:00").toISOString());
  });

  it("blocks when the oldest unpaid fee is more than N days late, and not before", () => {
    const f = facts({ oldestUnpaidDueDate: "2026-12-08" });
    const p = { ...policy, timeWindowsEnabled: false };
    const onDay7 = evaluateAccess({ now: at("2026-12-15T12:00:00"), timeZone: TZ, policy: p, facts: f });
    expect(onDay7.allowed).toBe(true);
    expect(onDay7.validUntil?.toISOString()).toBe(at("2026-12-16T00:00:00").toISOString());
    const onDay8 = evaluateAccess({ now: at("2026-12-16T00:00:01"), timeZone: TZ, policy: p, facts: f });
    expect(onDay8.allowed).toBe(false);
    expect(onDay8.code).toBe("fee_overdue");
    expect(onDay8.device).toBeNull();
  });

  it("says an allowed student's fee is unpaid and when the door will block them", () => {
    const p = { ...policy, timeWindowsEnabled: false, feeOverdueDays: 1 };
    const unpaid = evaluateAccess({ now: at("2026-12-15T12:00:00"), timeZone: TZ, policy: p, facts: facts({ oldestUnpaidDueDate: "2026-12-14" }) });
    expect(unpaid.allowed).toBe(true);
    expect(unpaid.reason).toBe("Fee plan active. Fee due on 2026-12-14 is unpaid; blocks from 2026-12-16.");
    const paid = evaluateAccess({ now: at("2026-12-15T12:00:00"), timeZone: TZ, policy: p, facts: facts() });
    expect(paid.reason).toBe("Fee plan active and fees up to date.");
  });

  it("makes a plan's fee due when the plan starts, so the grace days are the only free days", () => {
    // Enrolled today, starting today: due today. With a 1-day grace the door blocks the day after tomorrow.
    expect(planFeeDueDate("2026-12-14", "2026-12-14")).toBe("2026-12-14");
    // Backdated start: due the day it is invoiced, not in the past.
    expect(planFeeDueDate("2026-12-01", "2026-12-13")).toBe("2026-12-13");
    // Renewal booked ahead: due when the new plan starts.
    expect(planFeeDueDate("2027-01-12", "2026-12-14")).toBe("2027-01-12");

    const p = { ...policy, timeWindowsEnabled: false, feeOverdueDays: 1 };
    const f = facts({ planStartDate: "2026-12-14", oldestUnpaidDueDate: planFeeDueDate("2026-12-14", "2026-12-14") });
    expect(evaluateAccess({ now: at("2026-12-15T20:00:00"), timeZone: TZ, policy: p, facts: f }).allowed).toBe(true);
    const blocked = evaluateAccess({ now: at("2026-12-16T09:00:00"), timeZone: TZ, policy: p, facts: f });
    expect(blocked.allowed).toBe(false);
    expect(blocked.code).toBe("fee_overdue");
  });

  it("does not block for fees when rules are switched off", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T12:00:00"), timeZone: TZ, policy: { ...policy, enabled: false },
      facts: facts({ oldestUnpaidDueDate: "2026-11-01" }),
    });
    expect(d.allowed).toBe(true);
  });

  it("lets a staff allow override beat fee and time rules until it ends", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T20:00:00"), timeZone: TZ, policy,
      facts: facts({
        oldestUnpaidDueDate: "2026-11-01",
        overrides: [{ id: "ao1", kind: "allow", reason: "Extra practice", startsAt: at("2026-12-16T19:55:00"), endsAt: at("2026-12-16T21:00:00"), createdAt: at("2026-12-16T19:55:00") }],
      }),
    });
    expect(d).toMatchObject({ allowed: true, code: "manual_allow", overrideId: "ao1" });
    expect(d.device?.to.toISOString()).toBe(at("2026-12-16T21:00:00").toISOString());
    expect(d.nextCheckAt.toISOString()).toBe(at("2026-12-16T21:00:00").toISOString());
  });

  it("lets the newest override win when allow and block overlap", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T17:10:00"), timeZone: TZ, policy,
      facts: facts({
        overrides: [
          { id: "a", kind: "allow", reason: "x", startsAt: at("2026-12-16T09:00:00"), endsAt: null, createdAt: at("2026-12-16T09:00:00") },
          { id: "b", kind: "block", reason: "Behaviour", startsAt: at("2026-12-16T10:00:00"), endsAt: null, createdAt: at("2026-12-16T10:00:00") },
        ],
      }),
    });
    expect(d).toMatchObject({ allowed: false, code: "manual_block", overrideId: "b" });
  });

  it("never lets an allow override open the door for an archived student", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T17:10:00"), timeZone: TZ, policy,
      facts: facts({
        memberStatus: "archived",
        overrides: [{ id: "a", kind: "allow", reason: "x", startsAt: at("2026-12-16T09:00:00"), endsAt: null, createdAt: at("2026-12-16T09:00:00") }],
      }),
    });
    expect(d.code).toBe("member_inactive");
  });

  it("blocks without an active plan and re-checks when the next plan starts", () => {
    const d = evaluateAccess({
      now: at("2026-12-16T12:00:00"), timeZone: TZ, policy: { ...policy, timeWindowsEnabled: false },
      facts: facts({ planStatus: "scheduled", planStartDate: null, planEndDate: null, nextPlanStartDate: "2026-12-20" }),
    });
    expect(d.code).toBe("no_active_plan");
    expect(d.nextCheckAt.toISOString()).toBe(at("2026-12-17T12:00:00").toISOString());
  });

  it("normalizes bad stored policy values to defaults", () => {
    expect(normalizePolicy({ feeOverdueDays: 500, deviceMode: "nope", enabled: "yes" })).toEqual(DEFAULT_ACCESS_POLICY);
  });
});

describe("saving access decisions", () => {
  it("gives the evaluation time one type everywhere, which Postgres refuses to guess", async () => {
    const saved: string[] = [];
    const rows = async (sql: string) => {
      if (/INSERT INTO forge\.member_access_state/.test(sql)) saved.push(sql);
      return /FROM forge\.members m/.test(sql) ? [{ id: "m_1", ...facts() }] : [];
    };
    const context = { db: { rows, one: async () => undefined }, session: null } as unknown as Context;
    await evaluateAndStore(context, { id: "b_1", timeZone: TZ }, policy, ["m_1"], at("2026-12-16T17:10:00"));
    // Used once as a column and once inside CASE: without the cast Postgres answers
    // "inconsistent types deduced for parameter $2" and no decision is ever stored.
    expect(saved).toHaveLength(1);
    expect(saved[0]!.match(/\$2\b/g)).toHaveLength(2);
    expect(saved[0]!.match(/\$2::timestamptz/g)).toHaveLength(2);
  });
});

describe("device sync decisions", () => {
  const now = at("2026-12-16T12:00:00");
  it("skips a push when the device already holds the same window", () => {
    const from = at("2026-12-16T16:45:00");
    const to = at("2026-12-16T18:15:00");
    expect(sameDeviceWindow({ from, to }, { from, to, status: "synced" }, now)).toBe(true);
    expect(sameDeviceWindow({ from, to }, { from, to, status: "failed" }, now)).toBe(false);
  });
  it("treats an already expired validity as blocked", () => {
    expect(sameDeviceWindow(null, { from: at("2026-12-14T16:45:00"), to: at("2026-12-14T18:15:00"), status: "synced" }, now)).toBe(true);
    expect(sameDeviceWindow(null, { from: at("2026-12-16T11:00:00"), to: at("2026-12-16T13:00:00"), status: "synced" }, now)).toBe(false);
  });
});

describe("punch classification with access rules", () => {
  it("rejects a punch outside the allowed time with the rule's reason", () => {
    const result = classifyBiometricPunch({
      branchTimeZone: TZ,
      punchTimeRaw: "2026-12-16 20:00:00",
      serverNow: at("2026-12-16T20:05:00"),
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m1", memberStatus: "active", accessStatus: "active" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
      accessDecision: { allowed: false, reason: "Outside allowed class time." },
    });
    expect(result.ingestStatus).toBe("rejected_policy");
    expect(result.reason).toBe("Outside allowed class time.");
  });

  it("admits a staff-allowed student even when the plan check alone would reject", () => {
    const result = classifyBiometricPunch({
      branchTimeZone: TZ,
      punchTimeRaw: "2026-12-16 20:00:00",
      serverNow: at("2026-12-16T20:05:00"),
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m1", memberStatus: "active", accessStatus: "expired" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
      accessDecision: { allowed: true, reason: "Allowed by staff" },
    });
    expect(result.ingestStatus).toBe("admitted");
  });
});
