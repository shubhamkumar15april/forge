import "server-only";
import { gymDay, parseDeviceLocalPunchAt } from "../domain/dates";

export type PunchIngestStatus =
  | "admitted"
  | "unmapped"
  | "clock_skew_review"
  | "rejected_policy"
  | "cooldown_duplicate"
  | "revoked_device";

export interface PunchClassificationInput {
  branchTimeZone: string;
  punchTimeRaw: string;
  serverNow: Date;
  maxFutureSkewMinutes: number;
  deviceRevoked: boolean;
  mapping: {
    memberId: string;
    memberStatus: string;
    accessStatus: string;
  } | null;
  lastCheckInAt: Date | null;
  cooldownMinutes: number;
  /** Phase 1 access rules evaluated at the punch time (time windows, fee block, staff overrides). */
  accessDecision?: { allowed: boolean; reason: string } | null;
}

export interface PunchClassificationResult {
  ingestStatus: PunchIngestStatus;
  punchAt: Date;
  punchGymDay: string;
  clockSkewInvalid: boolean;
  reason: string;
}

/**
 * Classifies an incoming TimeWatch punch record under Forge A22 hardware/clock-skew/policy rules.
 */
export function classifyBiometricPunch(input: PunchClassificationInput): PunchClassificationResult {
  const parsed = parseDeviceLocalPunchAt(input.branchTimeZone, input.punchTimeRaw);
  if (!parsed) {
    return {
      ingestStatus: "clock_skew_review",
      punchAt: input.serverNow,
      punchGymDay: gymDay(input.branchTimeZone, input.serverNow),
      clockSkewInvalid: true,
      reason: "Unparseable device punch timestamp.",
    };
  }

  const punchGymDay = gymDay(input.branchTimeZone, parsed);

  if (input.deviceRevoked) {
    return {
      ingestStatus: "revoked_device",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: false,
      reason: "Biometric device credential is revoked.",
    };
  }

  const skewMs = parsed.getTime() - input.serverNow.getTime();
  if (skewMs > input.maxFutureSkewMinutes * 60_000) {
    return {
      ingestStatus: "clock_skew_review",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: true,
      reason: `Punch timestamp is ${Math.round(skewMs / 60_000)}m ahead of server time (max ${input.maxFutureSkewMinutes}m).`,
    };
  }

  if (!input.mapping) {
    return {
      ingestStatus: "unmapped",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: false,
      reason: "Device UserID is not mapped to a Forge student.",
    };
  }

  // When access rules are on, their decision (which already covers plan status and staff overrides) wins.
  if (!input.accessDecision && (input.mapping.memberStatus !== "active" || input.mapping.accessStatus !== "active")) {
    return {
      ingestStatus: "rejected_policy",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: false,
      reason: `Student access status is '${input.mapping.accessStatus}' (${input.mapping.memberStatus}).`,
    };
  }

  if (input.accessDecision && !input.accessDecision.allowed) {
    return {
      ingestStatus: "rejected_policy",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: false,
      reason: input.accessDecision.reason,
    };
  }

  if (
    input.lastCheckInAt &&
    parsed.getTime() >= input.lastCheckInAt.getTime() &&
    parsed.getTime() - input.lastCheckInAt.getTime() < input.cooldownMinutes * 60_000
  ) {
    return {
      ingestStatus: "cooldown_duplicate",
      punchAt: parsed,
      punchGymDay,
      clockSkewInvalid: false,
      reason: `Within duplicate check-in cooldown (${input.cooldownMinutes}m).`,
    };
  }

  return {
    ingestStatus: "admitted",
    punchAt: parsed,
    punchGymDay,
    clockSkewInvalid: false,
    reason: "Admitted cleanly via biometric scan.",
  };
}
