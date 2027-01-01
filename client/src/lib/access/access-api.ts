"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useDemoStore } from "@/demo/demo-store";
import {
  DEFAULT_ACCESS_POLICY,
  effectiveWindows,
  evaluateAccess,
  normalizePolicy,
  type AccessCode,
  type AccessFacts,
  type AccessPolicy,
  type BatchSchedule,
  type WeeklyWindow,
} from "@/server/domain/access-rules";

/** Data access for Phase 1 door-access rules (server or browser-only demo mode). */

export type { AccessCode, AccessPolicy, WeeklyWindow };

export const ACCESS_CODE_LABELS: Record<AccessCode | "pending", string> = {
  allowed: "Allowed",
  manual_allow: "Allowed by staff",
  manual_block: "Blocked by staff",
  member_inactive: "Student inactive",
  no_active_plan: "No active fee plan",
  fee_overdue: "Fees overdue",
  outside_window: "Outside class time",
  pending: "Not checked yet",
};

export interface AccessCounts {
  total: number; allowed: number; blocked: number; feeOverdue: number; manualBlock: number; manualAllow: number;
  outsideWindow: number; noActivePlan: number; waiting: number; lastCheckedAt: string | null;
}
export interface AccessSummary { policy: AccessPolicy; counts: AccessCounts; devices: number; syncFailures: number }
export interface AccessBranchRow extends AccessCounts {
  id: string; name: string; timeZone: string; isCurrent: boolean; rulesEnabled: boolean; devices: number; syncFailures: number;
}
export interface AccessMemberRow {
  id: string; memberCode: string; name: string; allowed: boolean; code: AccessCode | "pending"; reason: string;
  validUntil: string | null; nextCheckAt: string | null; evaluatedAt: string | null; changedAt: string | null;
}
export interface AccessOverrideRow {
  id: string; kind: "allow" | "block"; reason: string; startsAt: string; endsAt: string | null; createdAt: string;
  revokedAt?: string | null; createdBy: string; memberId?: string; memberCode?: string; memberName?: string;
}
export interface AccessMemberDetail {
  memberId: string;
  policy: AccessPolicy;
  live: { allowed: boolean; code: AccessCode; reason: string; validUntil: string | null; nextCheckAt: string; deviceFrom: string | null; deviceTo: string | null };
  facts: { planStatus: string; planEndDate: string | null; oldestUnpaidDueDate: string | null; batches: BatchSchedule[] };
  windowSource: "student" | "batch" | "none";
  effectiveWindows: WeeklyWindow[];
  windows: Array<WeeklyWindow & { id: string }>;
  overrides: AccessOverrideRow[];
  devices: Array<{ id: string; deviceSerial: string; deviceName: string | null; externalUserId: string; syncStatus: string; accessFrom: string | null; accessTo: string | null; lastError: string | null }>;
  sync?: { pushed: number; failed: number };
}
export interface OverrideInput { kind: "allow" | "block"; reason: string; endsAt: string | null; startsAt?: string | null }

// ---------- Demo storage ----------

interface DemoAccess {
  policy: AccessPolicy;
  version: number;
  windows: Array<WeeklyWindow & { id: string; memberId: string }>;
  overrides: Array<AccessOverrideRow & { memberId: string }>;
}

const DEMO_KEY = "forge.demo.access.v1";
const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

function readDemo(): DemoAccess {
  try {
    const raw = window.localStorage.getItem(DEMO_KEY);
    if (raw) return JSON.parse(raw) as DemoAccess;
  } catch {
    // fall back to a fresh seed
  }
  return { policy: { ...DEFAULT_ACCESS_POLICY, enabled: true, timeWindowsEnabled: true }, version: 1, windows: [], overrides: [] };
}

function writeDemo(state: DemoAccess) {
  try {
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors in demo mode
  }
}

function demoBatches(memberId: string): BatchSchedule[] {
  try {
    const raw = window.localStorage.getItem("forge.demo.dance.v1");
    if (!raw) return [];
    const dance = JSON.parse(raw) as {
      batches: Array<{ id: string; name: string; weekdays: number[]; startTime: string; durationMinutes: number; status: string }>;
      batchStudents: Array<{ batchId: string; memberId: string; leftOn: string | null }>;
    };
    const ids = new Set(dance.batchStudents.filter((s) => s.memberId === memberId && !s.leftOn).map((s) => s.batchId));
    return dance.batches
      .filter((b) => ids.has(b.id) && b.status === "active")
      .map((b) => ({ weekdays: b.weekdays, startTime: b.startTime, durationMinutes: b.durationMinutes, label: b.name }));
  } catch {
    return [];
  }
}

// ---------- Hook ----------

export function useAccessApi() {
  const { apiFetch } = useSession();
  const demoStore = useDemoStore();
  const demo = isDemoMode();
  const { state, getDerivedMemberStatus } = demoStore;

  return useMemo(() => {
    if (demo) {
      const timeZone = state.branch.timeZone;
      const factsFor = (memberId: string, access: DemoAccess): AccessFacts => {
        const member = state.members.find((m) => m.id === memberId);
        const today = state.todayGymDay;
        const plan = state.memberships
          .filter((m) => m.memberId === memberId && m.status === "active" && m.startDate <= today && m.endDate >= today)
          .sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
        const unpaid = state.invoices
          .filter((i) => i.memberId === memberId && (i.status === "open" || i.status === "partially_paid") && i.totalMinor > 0)
          .map((i) => i.dueDate)
          .sort()[0] ?? null;
        return {
          memberStatus: member?.status ?? "anonymized",
          planStatus: getDerivedMemberStatus(memberId),
          planStartDate: plan?.startDate ?? null,
          planEndDate: plan?.endDate ?? null,
          nextPlanStartDate: null,
          oldestUnpaidDueDate: unpaid,
          memberWindows: access.windows.filter((w) => w.memberId === memberId),
          batches: demoBatches(memberId),
          overrides: access.overrides
            .filter((o) => o.memberId === memberId && !o.revokedAt)
            .map((o) => ({ id: o.id, kind: o.kind, reason: o.reason, startsAt: new Date(o.startsAt), endsAt: o.endsAt ? new Date(o.endsAt) : null, createdAt: new Date(o.createdAt) })),
        };
      };
      const decide = (memberId: string, access = readDemo()) =>
        evaluateAccess({ now: new Date(), timeZone, policy: access.policy, facts: factsFor(memberId, access) });
      const rows = (): AccessMemberRow[] => {
        const access = readDemo();
        return state.members.filter((m) => m.status !== "anonymized").map((m) => {
          const d = decide(m.id, access);
          return {
            id: m.id, memberCode: m.memberCode, name: `${m.firstName} ${m.lastName}`.trim(), allowed: d.allowed, code: d.code,
            reason: d.reason, validUntil: d.validUntil?.toISOString() ?? null, nextCheckAt: d.nextCheckAt.toISOString(),
            evaluatedAt: new Date().toISOString(), changedAt: null,
          };
        });
      };
      const counts = (items: AccessMemberRow[]): AccessCounts => ({
        total: items.length,
        allowed: items.filter((r) => r.allowed).length,
        blocked: items.filter((r) => !r.allowed).length,
        feeOverdue: items.filter((r) => r.code === "fee_overdue").length,
        manualBlock: items.filter((r) => r.code === "manual_block").length,
        manualAllow: items.filter((r) => r.code === "manual_allow").length,
        outsideWindow: items.filter((r) => r.code === "outside_window").length,
        noActivePlan: items.filter((r) => r.code === "no_active_plan").length,
        waiting: 0,
        lastCheckedAt: new Date().toISOString(),
      });
      const detail = (memberId: string): AccessMemberDetail => {
        const access = readDemo();
        const facts = factsFor(memberId, access);
        const d = evaluateAccess({ now: new Date(), timeZone, policy: access.policy, facts });
        const windows = access.windows.filter((w) => w.memberId === memberId);
        return {
          memberId, policy: access.policy,
          live: {
            allowed: d.allowed, code: d.code, reason: d.reason, validUntil: d.validUntil?.toISOString() ?? null,
            nextCheckAt: d.nextCheckAt.toISOString(), deviceFrom: d.device?.from.toISOString() ?? null, deviceTo: d.device?.to.toISOString() ?? null,
          },
          facts: { planStatus: facts.planStatus, planEndDate: facts.planEndDate, oldestUnpaidDueDate: facts.oldestUnpaidDueDate, batches: facts.batches },
          windowSource: windows.length ? "student" : facts.batches.length ? "batch" : "none",
          effectiveWindows: effectiveWindows(facts, access.policy),
          windows,
          overrides: access.overrides.filter((o) => o.memberId === memberId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10),
          devices: [],
        };
      };
      return {
        demo: true as const,
        async getPolicy() { const a = readDemo(); return { policy: a.policy, version: a.version }; },
        async savePolicy(version: number, input: Partial<AccessPolicy>) {
          const a = readDemo();
          if (a.version !== version) throw new Error("Someone else changed these rules. Reload and try again.");
          a.policy = normalizePolicy({ ...a.policy, ...input });
          a.version += 1;
          writeDemo(a);
          return { policy: a.policy, version: a.version };
        },
        async getSummary(): Promise<AccessSummary> {
          return { policy: readDemo().policy, counts: counts(rows()), devices: 0, syncFailures: 0 };
        },
        async listBranches(): Promise<AccessBranchRow[]> {
          return [{ id: state.branch.id, name: state.branch.name, timeZone, isCurrent: true, rulesEnabled: readDemo().policy.enabled, devices: 0, syncFailures: 0, ...counts(rows()) }];
        },
        async listMembers(filter: { status?: "all" | "allowed" | "blocked"; code?: string; q?: string }) {
          const q = filter.q?.trim().toLowerCase();
          const items = rows().filter((r) =>
            (filter.status !== "allowed" || r.allowed) && (filter.status !== "blocked" || !r.allowed)
            && (!filter.code || r.code === filter.code)
            && (!q || r.name.toLowerCase().includes(q) || r.memberCode.toLowerCase().includes(q)));
          return { items: items.sort((a, b) => a.name.localeCompare(b.name)), nextCursor: null as string | null };
        },
        async getMember(memberId: string) { return detail(memberId); },
        async checkMember(memberId: string) { return { ...detail(memberId), sync: { pushed: 0, failed: 0 } }; },
        async putWindows(memberId: string, windows: WeeklyWindow[]) {
          const a = readDemo();
          a.windows = [...a.windows.filter((w) => w.memberId !== memberId), ...windows.map((w) => ({ ...w, id: uid("aw"), memberId }))];
          writeDemo(a);
          return detail(memberId);
        },
        async createOverride(memberId: string, input: OverrideInput) {
          const a = readDemo();
          const now = new Date().toISOString();
          a.overrides.push({ id: uid("ao"), memberId, kind: input.kind, reason: input.reason, startsAt: input.startsAt ?? now, endsAt: input.endsAt, createdAt: now, revokedAt: null, createdBy: "Demo user" });
          writeDemo(a);
          return detail(memberId);
        },
        async revokeOverride(overrideId: string) {
          const a = readDemo();
          const o = a.overrides.find((x) => x.id === overrideId);
          if (!o) throw new Error("Override not found.");
          o.revokedAt = new Date().toISOString();
          writeDemo(a);
          return detail(o.memberId);
        },
        async listOverrides(): Promise<AccessOverrideRow[]> {
          const now = Date.now();
          return readDemo().overrides
            .filter((o) => !o.revokedAt && (!o.endsAt || new Date(o.endsAt).getTime() > now))
            .map((o) => {
              const m = state.members.find((x) => x.id === o.memberId);
              return { ...o, memberCode: m?.memberCode, memberName: m ? `${m.firstName} ${m.lastName}` : o.memberId };
            });
        },
      };
    }

    const enc = encodeURIComponent;
    return {
      demo: false as const,
      async getPolicy() { return (await apiFetch<{ policy: AccessPolicy; version: number }>("/api/v1/access/policy")).data; },
      async savePolicy(version: number, input: Partial<AccessPolicy>) {
        return (await apiFetch<{ policy: AccessPolicy; version: number }>("/api/v1/access/policy", { method: "PUT", body: input, ifMatch: version })).data;
      },
      async getSummary() { return (await apiFetch<AccessSummary>("/api/v1/access/summary")).data; },
      async listBranches() { return (await apiFetch<{ items: AccessBranchRow[] }>("/api/v1/access/branches")).data.items; },
      async listMembers(filter: { status?: "all" | "allowed" | "blocked"; code?: string; q?: string; cursor?: string | null }) {
        const params = new URLSearchParams();
        if (filter.status && filter.status !== "all") params.set("status", filter.status);
        if (filter.code) params.set("code", filter.code);
        if (filter.q?.trim()) params.set("q", filter.q.trim());
        if (filter.cursor) params.set("cursor", filter.cursor);
        const query = params.toString();
        return (await apiFetch<{ items: AccessMemberRow[]; nextCursor: string | null }>(`/api/v1/access/members${query ? `?${query}` : ""}`)).data;
      },
      async getMember(memberId: string) { return (await apiFetch<AccessMemberDetail>(`/api/v1/access/members/${enc(memberId)}`)).data; },
      async checkMember(memberId: string) {
        return (await apiFetch<AccessMemberDetail>(`/api/v1/access/members/${enc(memberId)}/check`, { method: "POST", body: {} })).data;
      },
      async putWindows(memberId: string, windows: WeeklyWindow[]) {
        return (await apiFetch<AccessMemberDetail>(`/api/v1/access/members/${enc(memberId)}/windows`, { method: "PUT", body: { windows } })).data;
      },
      async createOverride(memberId: string, input: OverrideInput) {
        return (await apiFetch<AccessMemberDetail>(`/api/v1/access/members/${enc(memberId)}/overrides`, { method: "POST", body: input })).data;
      },
      async revokeOverride(overrideId: string) {
        return (await apiFetch<AccessMemberDetail>(`/api/v1/access/overrides/${enc(overrideId)}/revoke`, { method: "POST", body: {} })).data;
      },
      async listOverrides() { return (await apiFetch<{ items: AccessOverrideRow[] }>("/api/v1/access/overrides")).data.items; },
    };
  }, [apiFetch, demo, state, getDerivedMemberStatus]);
}
