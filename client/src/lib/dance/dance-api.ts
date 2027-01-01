"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useDemoStore } from "@/demo/demo-store";

/** Data access for dance styles, levels, batches and guardians (server or demo mode). */

export interface DanceStyle { id: string; name: string; description: string | null; color: string | null; active: boolean; version: number }
export interface DanceLevel { id: string; name: string; sortOrder: number; active: boolean; version: number }
export interface BatchInput {
  name: string; styleId: string; levelId: string | null; instructorId: string | null; ageGroup: string | null;
  /** Everyone who teaches it. The first one takes the scheduled classes. */
  instructorIds?: string[];
  weekdays: number[]; startTime: string; durationMinutes: number; room: string | null; capacity: number;
  startsOn: string; endsOn: string | null; status?: "active" | "paused" | "archived";
  /** The fee plan students of this batch are billed on. */
  planId?: string | null;
}
export interface BatchSummary extends Required<Omit<BatchInput, "planId" | "instructorIds">> {
  instructorIds?: string[];
  planId?: string | null;
  id: string; version: number; styleName: string; styleColor: string | null; levelName: string | null;
  instructorName: string | null; activeStudents: number;
  feeName?: string | null; feeVersionId?: string | null; feeMinor?: number | null; feeDays?: number | null; feeCurrency?: string | null;
}
export interface BatchStudent { id: string; memberCode: string; firstName: string; lastName: string; joinedOn: string; leftOn: string | null; inChat?: boolean }
export interface BatchDetail extends BatchSummary { students: BatchStudent[] }
export interface Guardian {
  id: string; fullName: string; relationship: string; phone: string | null; email: string | null; version: number;
  isPrimary: boolean; receivesBilling: boolean; receivesReminders: boolean; mediaConsent: boolean;
}
export type GuardianInput = Partial<Omit<Guardian, "id" | "version">>;

export const WEEKDAYS = [
  { value: 1, short: "Mon", label: "Monday" },
  { value: 2, short: "Tue", label: "Tuesday" },
  { value: 3, short: "Wed", label: "Wednesday" },
  { value: 4, short: "Thu", label: "Thursday" },
  { value: 5, short: "Fri", label: "Friday" },
  { value: 6, short: "Sat", label: "Saturday" },
  { value: 7, short: "Sun", label: "Sunday" },
] as const;

export const SUGGESTED_STYLES = ["Bharatanatyam", "Kathak", "Hip-hop", "Contemporary", "Bollywood", "Ballet"];
export const SUGGESTED_LEVELS = ["Beginner", "Intermediate", "Advanced"];

export function formatWeekdays(days: readonly number[]): string {
  return days.map((d) => WEEKDAYS.find((w) => w.value === d)?.short ?? "?").join(", ");
}

// ---------- Demo storage ----------

interface DemoDance {
  styles: DanceStyle[];
  levels: DanceLevel[];
  batches: (Required<Omit<BatchInput, "planId" | "instructorIds">> & { planId?: string | null; instructorIds?: string[]; id: string; version: number })[];
  batchStudents: { batchId: string; memberId: string; joinedOn: string; leftOn: string | null }[];
  guardians: (Guardian & { memberId: string })[];
}

const DEMO_KEY = "forge.demo.dance.v1";
const today = () => new Date().toISOString().slice(0, 10);
const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

function seed(): DemoDance {
  const colors = ["#C81E5A", "#D97706", "#7C3AED", "#0891B2", "#DB2777", "#2563EB"];
  const styles = SUGGESTED_STYLES.map((name, i) => ({ id: `sty_demo${i}`, name, description: null, color: colors[i] ?? null, active: true, version: 1 }));
  const levels = SUGGESTED_LEVELS.map((name, i) => ({ id: `lvl_demo${i}`, name, sortOrder: i, active: true, version: 1 }));
  return {
    styles,
    levels,
    batches: [
      { id: "bat_demo1", name: "Kathak Juniors", styleId: "sty_demo1", levelId: "lvl_demo0", instructorId: null, ageGroup: "8-12 years", weekdays: [2, 4, 6], startTime: "17:30", durationMinutes: 60, room: "Studio A", capacity: 20, startsOn: today(), endsOn: null, status: "active", version: 1 },
      { id: "bat_demo2", name: "Hip-hop Teens", styleId: "sty_demo2", levelId: "lvl_demo1", instructorId: null, ageGroup: "13-17 years", weekdays: [1, 3, 5], startTime: "18:30", durationMinutes: 75, room: "Studio B", capacity: 25, startsOn: today(), endsOn: null, status: "active", version: 1 },
    ],
    batchStudents: [],
    guardians: [],
  };
}

function readDemo(): DemoDance {
  try {
    const raw = window.localStorage.getItem(DEMO_KEY);
    if (raw) return JSON.parse(raw) as DemoDance;
  } catch {
    // fall through to a fresh seed
  }
  const fresh = seed();
  writeDemo(fresh);
  return fresh;
}

function writeDemo(state: DemoDance) {
  try {
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors in demo mode
  }
}

// ---------- Hook ----------

export function useDanceApi() {
  const { apiFetch } = useSession();
  const demoStore = useDemoStore();
  const demo = isDemoMode();
  const members = demoStore.state.members;
  const trainers = demoStore.state.trainers;
  const plans = demoStore.state.plans;

  return useMemo(() => {
    const summarize = (state: DemoDance, b: DemoDance["batches"][number]): BatchSummary => {
      const style = state.styles.find((s) => s.id === b.styleId);
      const plan = plans.find((item) => item.id === b.planId);
      const fee = plan?.versions.find((v) => v.id === plan.currentVersionId);
      const instructorIds = b.instructorIds ?? (b.instructorId ? [b.instructorId] : []);
      return {
        ...b,
        instructorIds,
        feeName: plan?.name ?? null, feeVersionId: fee?.id ?? null, feeMinor: fee?.priceMinor ?? null,
        feeDays: fee?.durationDays ?? null, feeCurrency: fee?.currency ?? null,
        styleName: style?.name ?? "Style",
        styleColor: style?.color ?? null,
        levelName: state.levels.find((l) => l.id === b.levelId)?.name ?? null,
        instructorName: instructorIds.map((id) => trainers.find((t) => t.id === id)?.name).filter(Boolean).join(", ") || null,
        activeStudents: state.batchStudents.filter((s) => s.batchId === b.id && !s.leftOn).length,
      };
    };

    if (demo) {
      return {
        demo: true as const,
        async listStyles() { return readDemo().styles; },
        async createStyle(input: { name: string; color?: string | null }) {
          const state = readDemo();
          if (state.styles.some((s) => s.name.toLowerCase() === input.name.trim().toLowerCase())) throw new Error("A style with this name already exists.");
          state.styles.push({ id: uid("sty"), name: input.name.trim(), description: null, color: input.color ?? null, active: true, version: 1 });
          writeDemo(state);
        },
        async listLevels() { return [...readDemo().levels].sort((a, b) => a.sortOrder - b.sortOrder); },
        async createLevel(input: { name: string; sortOrder: number }) {
          const state = readDemo();
          if (state.levels.some((l) => l.name.toLowerCase() === input.name.trim().toLowerCase())) throw new Error("A level with this name already exists.");
          state.levels.push({ id: uid("lvl"), name: input.name.trim(), sortOrder: input.sortOrder, active: true, version: 1 });
          writeDemo(state);
        },
        async updateStyle(style: DanceStyle, patch: { name?: string; active?: boolean }) {
          const state = readDemo();
          state.styles = state.styles.map((s) => (s.id === style.id ? { ...s, ...patch, version: s.version + 1 } : s));
          writeDemo(state);
        },
        async updateLevel(level: DanceLevel, patch: { name?: string; active?: boolean }) {
          const state = readDemo();
          state.levels = state.levels.map((l) => (l.id === level.id ? { ...l, ...patch, version: l.version + 1 } : l));
          writeDemo(state);
        },
        async listBatches() {
          const state = readDemo();
          return state.batches.map((b) => summarize(state, b));
        },
        async getBatch(id: string): Promise<BatchDetail> {
          const state = readDemo();
          const b = state.batches.find((x) => x.id === id);
          if (!b) throw new Error("Batch not found.");
          const students = state.batchStudents.filter((s) => s.batchId === id).flatMap((s) => {
            const m = members.find((x) => x.id === s.memberId);
            return m ? [{ id: m.id, memberCode: m.memberCode, firstName: m.firstName, lastName: m.lastName, joinedOn: s.joinedOn, leftOn: s.leftOn }] : [];
          });
          return { ...summarize(state, b), students };
        },
        async createBatch(input: BatchInput) {
          const state = readDemo();
          state.batches.push({ ...input, status: input.status ?? "active", id: uid("bat"), version: 1 });
          writeDemo(state);
          return { sessionsCreated: input.weekdays.length * 4 };
        },
        async updateBatch(id: string, _version: number, input: Partial<BatchInput>) {
          const state = readDemo();
          state.batches = state.batches.map((b) => (b.id === id ? { ...b, ...input, version: b.version + 1 } : b));
          writeDemo(state);
        },
        async scheduleBatch(id: string, weeks = 4) {
          const b = readDemo().batches.find((x) => x.id === id);
          return { sessionsCreated: (b?.weekdays.length ?? 0) * weeks };
        },
        async addStudent(batchId: string, memberId: string) {
          const state = readDemo();
          const b = state.batches.find((x) => x.id === batchId);
          const active = state.batchStudents.filter((s) => s.batchId === batchId && !s.leftOn && s.memberId !== memberId).length;
          if (b && active >= b.capacity) throw new Error("This batch is full.");
          state.batchStudents = state.batchStudents.filter((s) => !(s.batchId === batchId && s.memberId === memberId));
          state.batchStudents.push({ batchId, memberId, joinedOn: today(), leftOn: null });
          writeDemo(state);
        },
        async removeStudent(batchId: string, memberId: string) {
          const state = readDemo();
          state.batchStudents = state.batchStudents.map((s) => (s.batchId === batchId && s.memberId === memberId && !s.leftOn ? { ...s, leftOn: today() } : s));
          writeDemo(state);
        },
        async listGuardians(memberId: string) {
          return readDemo().guardians.filter((g) => g.memberId === memberId);
        },
        async addGuardian(memberId: string, input: GuardianInput) {
          const state = readDemo();
          const first = !state.guardians.some((g) => g.memberId === memberId);
          if (input.isPrimary || first) state.guardians = state.guardians.map((g) => (g.memberId === memberId ? { ...g, isPrimary: false } : g));
          state.guardians.push({
            id: uid("grd"), memberId, fullName: input.fullName ?? "", relationship: input.relationship ?? "parent",
            phone: input.phone ?? null, email: input.email ?? null, version: 1, isPrimary: input.isPrimary ?? first,
            receivesBilling: input.receivesBilling ?? true, receivesReminders: input.receivesReminders ?? true, mediaConsent: input.mediaConsent ?? false,
          });
          writeDemo(state);
        },
        async updateGuardian(memberId: string, guardian: Guardian, input: GuardianInput) {
          const state = readDemo();
          if (input.isPrimary) state.guardians = state.guardians.map((g) => (g.memberId === memberId ? { ...g, isPrimary: false } : g));
          state.guardians = state.guardians.map((g) => (g.memberId === memberId && g.id === guardian.id ? { ...g, ...input, version: g.version + 1 } : g));
          writeDemo(state);
        },
        async removeGuardian(memberId: string, guardianId: string) {
          const state = readDemo();
          state.guardians = state.guardians.filter((g) => !(g.memberId === memberId && g.id === guardianId));
          writeDemo(state);
        },
      };
    }

    return {
      demo: false as const,
      async listStyles() { return (await apiFetch<{ items: DanceStyle[] }>("/api/v1/dance-styles")).data.items; },
      async createStyle(input: { name: string; color?: string | null }) {
        await apiFetch("/api/v1/dance-styles", { method: "POST", body: input });
      },
      async listLevels() { return (await apiFetch<{ items: DanceLevel[] }>("/api/v1/dance-levels")).data.items; },
      async createLevel(input: { name: string; sortOrder: number }) {
        await apiFetch("/api/v1/dance-levels", { method: "POST", body: input });
      },
      async updateStyle(style: DanceStyle, patch: { name?: string; active?: boolean }) {
        await apiFetch(`/api/v1/dance-styles/${encodeURIComponent(style.id)}`, { method: "PATCH", body: patch, ifMatch: style.version });
      },
      async updateLevel(level: DanceLevel, patch: { name?: string; active?: boolean }) {
        await apiFetch(`/api/v1/dance-levels/${encodeURIComponent(level.id)}`, { method: "PATCH", body: patch, ifMatch: level.version });
      },
      async listBatches() { return (await apiFetch<{ items: BatchSummary[] }>("/api/v1/batches")).data.items; },
      async getBatch(id: string) { return (await apiFetch<BatchDetail>(`/api/v1/batches/${encodeURIComponent(id)}`)).data; },
      async createBatch(input: BatchInput) {
        return (await apiFetch<{ sessionsCreated: number }>("/api/v1/batches", { method: "POST", body: input })).data;
      },
      async updateBatch(id: string, version: number, input: Partial<BatchInput>) {
        await apiFetch(`/api/v1/batches/${encodeURIComponent(id)}`, { method: "PATCH", body: input, ifMatch: version });
      },
      async scheduleBatch(id: string, weeks = 4) {
        return (await apiFetch<{ sessionsCreated: number }>(`/api/v1/batches/${encodeURIComponent(id)}/sessions`, { method: "POST", body: { weeks } })).data;
      },
      async addStudent(batchId: string, memberId: string, joinChat = true) {
        await apiFetch(`/api/v1/batches/${encodeURIComponent(batchId)}/students`, { method: "POST", body: { memberId, joinChat } });
      },
      async removeStudent(batchId: string, memberId: string) {
        await apiFetch(`/api/v1/batches/${encodeURIComponent(batchId)}/students/${encodeURIComponent(memberId)}/remove`, { method: "POST", body: {} });
      },
      async listGuardians(memberId: string) {
        return (await apiFetch<{ items: Guardian[] }>(`/api/v1/members/${encodeURIComponent(memberId)}/guardians`)).data.items;
      },
      async addGuardian(memberId: string, input: GuardianInput) {
        await apiFetch(`/api/v1/members/${encodeURIComponent(memberId)}/guardians`, { method: "POST", body: input });
      },
      async updateGuardian(memberId: string, guardian: Guardian, input: GuardianInput) {
        await apiFetch(`/api/v1/members/${encodeURIComponent(memberId)}/guardians/${encodeURIComponent(guardian.id)}`, {
          method: "PATCH", body: input, ifMatch: guardian.version,
        });
      },
      async removeGuardian(memberId: string, guardianId: string) {
        await apiFetch(`/api/v1/members/${encodeURIComponent(memberId)}/guardians/${encodeURIComponent(guardianId)}`, { method: "DELETE" });
      },
    };
  }, [apiFetch, demo, members, trainers, plans]);
}
