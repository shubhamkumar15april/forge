"use client";

import React, { useCallback, useEffect, useState } from "react";
import { DoorOpen, RefreshCw, ShieldBan, ShieldCheck, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { useSession } from "@/lib/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { formatWeekdays, WEEKDAYS } from "@/lib/dance/dance-api";
import {
  ACCESS_CODE_LABELS,
  useAccessApi,
  type AccessBranchRow,
  type AccessMemberDetail,
  type AccessMemberRow,
  type AccessOverrideRow,
  type AccessPolicy,
  type AccessSummary,
  type WeeklyWindow,
} from "@/lib/access/access-api";
import { can } from "@/lib/access/permissions";

type Tab = "students" | "rules" | "overrides" | "branches";

const inputClass = "field field-sm w-full";
const labelClass = "mb-1 block text-xs font-semibold";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function when(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function tone(row: { allowed: boolean; code: string }): ForgeStatusTone {
  if (row.code === "pending") return "neutral";
  if (row.allowed) return row.code === "manual_allow" ? "scheduled" : "active";
  return row.code === "outside_window" ? "warning" : "danger";
}

function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  return d;
}

function toLocalInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AccessPage() {
  const api = useAccessApi();
  const { user, authenticated } = useSession();
  const { state: demoState } = useDemoStore();
  const me = api.demo ? { role: demoState.activeRole } : user;
  const canManage = can(me, "access.rules");
  const canDesk = can(me, "access.view");
  const isOwner = me?.role === "owner";

  const [tab, setTab] = useState<Tab>("students");
  const [summary, setSummary] = useState<AccessSummary | null>(null);
  const [filter, setFilter] = useState<{ status: "all" | "allowed" | "blocked"; code: string; q: string }>({ status: "blocked", code: "", q: "" });
  const [rows, setRows] = useState<AccessMemberRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<AccessMemberDetail | null>(null);
  const [selectedName, setSelectedName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const ready = api.demo || authenticated;

  const loadSummary = useCallback(async () => setSummary(await api.getSummary()), [api]);
  const loadRows = useCallback(async (cursor?: string | null) => {
    const page = await api.listMembers({ status: filter.status, code: filter.code || undefined, q: filter.q, ...(cursor ? { cursor } : {}) });
    setRows((prev) => (cursor ? [...prev, ...page.items] : page.items));
    setNextCursor(page.nextCursor);
  }, [api, filter]);

  useEffect(() => {
    if (!ready || !canDesk) return;
    let active = true;
    Promise.all([api.getSummary(), api.listMembers({ status: filter.status, code: filter.code || undefined, q: filter.q })])
      .then(([s, page]) => {
        if (!active) return;
        setSummary(s);
        setRows(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch((e) => active && setError(errorText(e, "Could not load door access.")));
    return () => {
      active = false;
    };
  }, [api, ready, canDesk, filter]);

  async function run(task: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await task();
      if (message) setNotice(message);
    } catch (e) {
      setError(errorText(e, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  const openMember = (row: AccessMemberRow) => run(async () => {
    setSelectedName(`${row.name} (${row.memberCode})`);
    setSelected(await api.getMember(row.id));
  });

  const afterChange = async (detail: AccessMemberDetail, message: string) => {
    setSelected(detail);
    await Promise.all([loadSummary(), loadRows()]);
    return message;
  };

  if (ready && !canDesk) {
    return (
      <div className="space-y-6">
        <PageHeader title="Entry & access" />
        <Card><p className="text-sm">Only front desk, branch admins and super admins can see door access.</p></Card>
      </div>
    );
  }

  const counts = summary?.counts;
  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "students", label: "Students" },
    { key: "rules", label: "Rules" },
    { key: "overrides", label: "Staff overrides" },
    ...(isOwner ? [{ key: "branches" as Tab, label: "All branches" }] : []),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Entry & access"
        subtitle="Who the biometric door lets in right now: class times, fee deadlines and staff overrides"
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setNotice(null)}>{notice}</Toast>

      {summary && !summary.policy.enabled ? (
        <Notice tone="warning">
          Fee and class-time rules are off for this branch. Students are allowed while their fee plan is active.
          {canManage ? " Turn the rules on in the Rules tab." : " Ask a branch admin to turn them on."}
        </Notice>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: "Allowed now", value: counts?.allowed, code: "", status: "allowed" as const },
          { label: "Blocked now", value: counts?.blocked, code: "", status: "blocked" as const },
          { label: "Fees overdue", value: counts?.feeOverdue, code: "fee_overdue", status: "blocked" as const },
          { label: "Outside class time", value: counts?.outsideWindow, code: "outside_window", status: "blocked" as const },
          { label: "Staff overrides", value: (counts?.manualAllow ?? 0) + (counts?.manualBlock ?? 0), code: "", status: "all" as const },
        ].map((card) => (
          <button key={card.label} type="button"
            onClick={() => { setTab(card.label === "Staff overrides" ? "overrides" : "students"); if (card.label !== "Staff overrides") setFilter({ status: card.status, code: card.code, q: "" }); }}
            className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 text-left hover:bg-[var(--color-bg-hover)]">
            <span className="block text-xs font-medium text-[var(--color-text-secondary)]">{card.label}</span>
            <span className="mt-1 block font-display text-2xl font-bold tabular-nums">{card.value ?? "…"}</span>
          </button>
        ))}
      </div>
      {counts ? (
        <p className="text-xs text-[var(--color-text-secondary)]">
          Last automatic check {when(counts.lastCheckedAt)}
          {counts.waiting ? ` · ${counts.waiting} waiting for the next check (runs every 2 minutes)` : ""}
          {summary?.devices ? ` · ${summary.devices} biometric device${summary.devices === 1 ? "" : "s"}` : " · No biometric device connected yet"}
          {summary?.syncFailures ? ` · ${summary.syncFailures} device update${summary.syncFailures === 1 ? "" : "s"} failed` : ""}
        </p>
      ) : null}

      <div role="tablist" aria-label="Access sections" className="tab-bar">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            aria-current={tab === t.key ? "true" : undefined}
            onClick={() => setTab(t.key)}
            className="tab-link shrink-0"
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "students" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
          <Card className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <div>
                <label htmlFor="access-status" className={labelClass}>Show</label>
                <select id="access-status" className={inputClass} value={filter.status}
                  onChange={(e) => setFilter({ ...filter, status: e.target.value as typeof filter.status })}>
                  <option value="all">Everyone</option>
                  <option value="blocked">Blocked</option>
                  <option value="allowed">Allowed</option>
                </select>
              </div>
              <div>
                <label htmlFor="access-code" className={labelClass}>Reason</label>
                <select id="access-code" className={inputClass} value={filter.code} onChange={(e) => setFilter({ ...filter, code: e.target.value })}>
                  <option value="">Any reason</option>
                  {Object.entries(ACCESS_CODE_LABELS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="access-q" className={labelClass}>Search</label>
                <input id="access-q" className={inputClass} placeholder="Name or student code" value={filter.q}
                  onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
              </div>
            </div>
            {rows.length ? (
              <ul className="divide-y divide-[var(--color-border)]">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => void openMember(r)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-left hover:bg-[var(--color-bg-hover)]">
                      <span className="flex min-w-0 items-center gap-3">
                        <Avatar name={r.name} />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold">{r.name} <span className="text-xs font-normal text-[var(--color-text-secondary)]">{r.memberCode}</span></span>
                          <span className="block text-xs text-[var(--color-text-secondary)]">{r.reason}</span>
                        </span>
                      </span>
                      <StatusBadge tone={tone(r)} label={ACCESS_CODE_LABELS[r.code] ?? r.code} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-[var(--color-text-secondary)]">No students match.</p>}
            {nextCursor ? <Button type="button" variant="ghost" onClick={() => void run(() => loadRows(nextCursor))}>Load more</Button> : null}
          </Card>

          {selected ? (
            <MemberPanel
              key={selected.memberId}
              detail={selected}
              name={selectedName}
              busy={busy}
              canManage={canManage}
              onClose={() => setSelected(null)}
              onCheck={() => run(async () => afterChange(await api.checkMember(selected.memberId), "Re-checked and devices updated."))}
              onOverride={(input) => run(async () => afterChange(
                await api.createOverride(selected.memberId, input),
                input.kind === "allow" ? "Student allowed." : "Student blocked.",
              ))}
              onRevoke={(id) => run(async () => afterChange(await api.revokeOverride(id), "Override ended."))}
              onWindows={(windows) => run(async () => afterChange(
                await api.putWindows(selected.memberId, windows),
                windows.length ? "Own times saved." : "Now using the batch schedule.",
              ))}
            />
          ) : (
            <Card><p className="text-sm text-[var(--color-text-secondary)]">Pick a student to see why they are allowed or blocked, extend their time, or block them.</p></Card>
          )}
        </div>
      ) : null}

      {tab === "rules" ? <RulesPanel api={api} canManage={canManage} onSaved={(m) => run(async () => { await Promise.all([loadSummary(), loadRows()]); return m; })} /> : null}
      {tab === "overrides" ? <OverridesPanel api={api} onRevoked={() => run(async () => { await Promise.all([loadSummary(), loadRows()]); return "Override ended."; })} /> : null}
      {tab === "branches" && isOwner ? <BranchesPanel api={api} /> : null}
    </div>
  );
}

type Api = ReturnType<typeof useAccessApi>;

function MemberPanel({ detail, name, busy, canManage, onClose, onCheck, onOverride, onRevoke, onWindows }: {
  detail: AccessMemberDetail;
  name: string;
  busy: boolean;
  canManage: boolean;
  onClose: () => void;
  onCheck: () => void;
  onOverride: (input: { kind: "allow" | "block"; reason: string; endsAt: string | null }) => void;
  onRevoke: (id: string) => void;
  onWindows: (windows: WeeklyWindow[]) => void;
}) {
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState(toLocalInput(endOfToday()));
  const [openEnded, setOpenEnded] = useState(false);
  const [windows, setWindows] = useState<WeeklyWindow[]>(detail.windows.map(({ weekdays, startTime, endTime, label }) => ({ weekdays, startTime, endTime, label })));
  const live = detail.live;
  const quick = (kind: "allow" | "block", minutes: number | "today") => {
    const end = minutes === "today" ? endOfToday() : new Date(Date.now() + minutes * 60_000);
    onOverride({ kind, reason: reason.trim() || (kind === "allow" ? "Extra time at the desk" : "Blocked at the desk"), endsAt: end.toISOString() });
  };
  const liveOverrides = detail.overrides.filter((o) => !o.revokedAt && (!o.endsAt || new Date(o.endsAt) > new Date()));

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <CardTitle>{name}</CardTitle>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <StatusBadge tone={tone(live)} label={ACCESS_CODE_LABELS[live.code]} />
            <span className="text-xs text-[var(--color-text-secondary)]">{live.reason}</span>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>

      <dl className="grid grid-cols-2 gap-2 text-xs">
        <dt className="text-[var(--color-text-secondary)]">Fee plan</dt><dd>{detail.facts.planStatus}{detail.facts.planEndDate ? ` until ${detail.facts.planEndDate}` : ""}</dd>
        <dt className="text-[var(--color-text-secondary)]">Oldest unpaid fee due</dt><dd>{detail.facts.oldestUnpaidDueDate ?? "Nothing due"}</dd>
        <dt className="text-[var(--color-text-secondary)]">{live.allowed ? "Allowed until" : "Door opens next"}</dt>
        <dd>{live.allowed ? (live.validUntil ? when(live.validUntil) : "No end") : when(live.deviceFrom)}</dd>
        <dt className="text-[var(--color-text-secondary)]">Next automatic check</dt><dd>{when(live.nextCheckAt)}</dd>
      </dl>

      <div className="space-y-2 rounded-lg border border-[var(--color-border)] p-3">
        <p className="text-xs font-semibold">Allow or block</p>
        <input aria-label="Reason" className={inputClass} maxLength={300} placeholder="Reason (saved in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" loading={busy} onClick={() => quick("allow", 30)}><DoorOpen className="size-3.5" aria-hidden="true" /> Allow 30 min</Button>
          <Button type="button" size="sm" variant="secondary" loading={busy} onClick={() => quick("allow", 60)}>Allow 1 hour</Button>
          <Button type="button" size="sm" variant="secondary" loading={busy} onClick={() => quick("allow", "today")}>Allow rest of today</Button>
          <Button type="button" size="sm" variant="ghost" loading={busy} onClick={() => quick("block", "today")}><ShieldBan className="size-3.5" aria-hidden="true" /> Block today</Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <div>
            <label htmlFor="override-until" className={labelClass}>Or until</label>
            <input id="override-until" type="datetime-local" className={inputClass} value={until} disabled={openEnded} onChange={(e) => setUntil(e.target.value)} />
          </div>
          {canManage ? (
            <label className="flex min-h-11 items-end gap-2 text-xs">
              <input type="checkbox" checked={openEnded} onChange={(e) => setOpenEnded(e.target.checked)} /> Until I remove it
            </label>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" loading={busy} disabled={!reason.trim()}
            onClick={() => onOverride({ kind: "allow", reason: reason.trim(), endsAt: openEnded ? null : new Date(until).toISOString() })}>
            <ShieldCheck className="size-3.5" aria-hidden="true" /> Allow until then
          </Button>
          <Button type="button" size="sm" variant="ghost" loading={busy} disabled={!reason.trim()}
            onClick={() => onOverride({ kind: "block", reason: reason.trim(), endsAt: openEnded ? null : new Date(until).toISOString() })}>
            Block until then
          </Button>
          <Button type="button" size="sm" variant="ghost" loading={busy} onClick={onCheck}><RefreshCw className="size-3.5" aria-hidden="true" /> Re-check now</Button>
        </div>
        {!canManage ? <p className="text-xs text-[var(--color-text-secondary)]">Front desk can allow or block for up to 24 hours.</p> : null}
      </div>

      {liveOverrides.length ? (
        <div>
          <p className="mb-1 text-xs font-semibold">Active staff overrides</p>
          <ul className="space-y-1 text-xs">
            {liveOverrides.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2">
                <span>{o.kind === "allow" ? "Allowed" : "Blocked"} until {o.endsAt ? when(o.endsAt) : "removed"} · {o.reason} · {o.createdBy}</span>
                <Button type="button" size="sm" variant="ghost" aria-label="End override" onClick={() => onRevoke(o.id)}><Trash2 className="size-3.5" aria-hidden="true" /></Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="text-xs font-semibold">Allowed days and times</p>
        <p className="text-xs text-[var(--color-text-secondary)]">
          {detail.windowSource === "student" ? "This student has their own times." : detail.windowSource === "batch" ? "From the student's batch schedule, with the entry and exit margins." : "No batch yet, so no time limit applies."}
          {!detail.policy.timeWindowsEnabled ? " Class-time rules are off, so these are not enforced yet." : ""}
        </p>
        <ul className="text-xs">
          {detail.effectiveWindows.map((w, i) => <li key={i}>{formatWeekdays(w.weekdays)} · {w.startTime}–{w.endTime}{w.label ? ` · ${w.label}` : ""}</li>)}
        </ul>
        {canManage ? (
          <details className="rounded-lg border border-[var(--color-border)] p-3">
            <summary className="cursor-pointer text-xs font-semibold">Set this student&apos;s own times</summary>
            <div className="mt-2 space-y-3">
              {windows.map((w, i) => (
                <fieldset key={i} className="space-y-2 rounded-lg border border-[var(--color-border)] p-2">
                  <legend className="sr-only">Time range {i + 1}</legend>
                  <div className="flex flex-wrap gap-1">
                    {WEEKDAYS.map((d) => {
                      const on = w.weekdays.includes(d.value);
                      return (
                        <label key={d.value} className={`flex min-h-9 items-center gap-1 rounded border px-2 text-xs ${on ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]" : "border-[var(--color-border)]"}`}>
                          <input type="checkbox" aria-label={d.label} checked={on}
                            onChange={(e) => setWindows(windows.map((x, j) => j !== i ? x : { ...x, weekdays: e.target.checked ? [...x.weekdays, d.value].sort() : x.weekdays.filter((v) => v !== d.value) }))} />
                          {d.short}
                        </label>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                    <input type="time" aria-label="From" className={inputClass} value={w.startTime} onChange={(e) => setWindows(windows.map((x, j) => j === i ? { ...x, startTime: e.target.value } : x))} />
                    <input type="time" aria-label="To" className={inputClass} value={w.endTime} onChange={(e) => setWindows(windows.map((x, j) => j === i ? { ...x, endTime: e.target.value } : x))} />
                    <Button type="button" size="sm" variant="ghost" aria-label="Remove time range" onClick={() => setWindows(windows.filter((_, j) => j !== i))}><Trash2 className="size-3.5" aria-hidden="true" /></Button>
                  </div>
                </fieldset>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="ghost" disabled={windows.length >= 14}
                  onClick={() => setWindows([...windows, { weekdays: [1, 3, 5], startTime: "17:00", endTime: "19:00", label: null }])}>Add time range</Button>
                <Button type="button" size="sm" loading={busy} disabled={windows.some((w) => !w.weekdays.length || w.endTime <= w.startTime)}
                  onClick={() => onWindows(windows)}>Save times</Button>
                {detail.windows.length ? <Button type="button" size="sm" variant="ghost" onClick={() => onWindows([])}>Use batch schedule instead</Button> : null}
              </div>
            </div>
          </details>
        ) : null}
      </div>

      {detail.devices.length ? (
        <div>
          <p className="mb-1 text-xs font-semibold">Biometric devices</p>
          <ul className="space-y-1 text-xs">
            {detail.devices.map((d) => (
              <li key={d.id}>
                {d.deviceName ?? d.deviceSerial} · user {d.externalUserId} · {d.syncStatus}
                {d.accessFrom && d.accessTo ? ` · open ${when(d.accessFrom)} to ${when(d.accessTo)}` : ""}
                {d.lastError ? <span className="block text-[var(--color-danger-text)]">{d.lastError}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="text-xs text-[var(--color-text-secondary)]">Not enrolled on a biometric device yet (Settings / Integrations).</p>}
    </Card>
  );
}

function RulesPanel({ api, canManage, onSaved }: { api: Api; canManage: boolean; onSaved: (message: string) => void }) {
  const [policy, setPolicy] = useState<AccessPolicy | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.getPolicy().then((p) => { if (active) { setPolicy(p.policy); setVersion(p.version); } })
      .catch((e) => active && setError(errorText(e, "Could not load rules.")));
    return () => { active = false; };
  }, [api]);

  if (!policy) return <Card>{error ? <Notice tone="error">{error}</Notice> : <SkeletonLines label="Loading rules" />}</Card>;
  const set = <K extends keyof AccessPolicy>(key: K, value: AccessPolicy[K]) => setPolicy({ ...policy, [key]: value });
  const num = (key: "feeOverdueDays" | "earlyEntryMinutes" | "lateExitMinutes", max: number, unit: string) => (
    <WholeNumberInput id={`policy-${key}`} disabled={!canManage} unit={unit} className={inputClass} value={String(policy[key])}
      onValueChange={(v) => set(key, Math.max(0, Math.min(max, v === "" ? 0 : Number(v))))} />
  );

  return (
    <Card className="max-w-2xl space-y-5">
      <CardTitle>Door access rules for this branch</CardTitle>
      <Notice tone="error">{error}</Notice>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" disabled={!canManage} checked={policy.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        <span><span className="font-semibold">Use fee and class-time rules</span><span className="block text-xs text-[var(--color-text-secondary)]">When off, a student is allowed whenever their fee plan is active. Staff overrides always work.</span></span>
      </label>
      <fieldset className="space-y-2" disabled={!policy.enabled}>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1" disabled={!canManage} checked={policy.feeBlockEnabled} onChange={(e) => set("feeBlockEnabled", e.target.checked)} />
          <span><span className="font-semibold">Block when fees are overdue</span><span className="block text-xs text-[var(--color-text-secondary)]">The student is let back in as soon as the fee is paid (online payments unblock straight away).</span></span>
        </label>
        <div className="max-w-xs">
          <label htmlFor="policy-feeOverdueDays" className={labelClass}>Days after the due date before blocking</label>
          {num("feeOverdueDays", 90, "days")}
        </div>
      </fieldset>
      <fieldset className="space-y-2" disabled={!policy.enabled}>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1" disabled={!canManage} checked={policy.timeWindowsEnabled} onChange={(e) => set("timeWindowsEnabled", e.target.checked)} />
          <span><span className="font-semibold">Only allow entry around class time</span><span className="block text-xs text-[var(--color-text-secondary)]">Uses each student&apos;s batch days and times, or their own times if set.</span></span>
        </label>
        <div className="grid max-w-md grid-cols-2 gap-3">
          <div><label htmlFor="policy-earlyEntryMinutes" className={labelClass}>Minutes early</label>{num("earlyEntryMinutes", 120, "min")}</div>
          <div><label htmlFor="policy-lateExitMinutes" className={labelClass}>Minutes after class</label>{num("lateExitMinutes", 120, "min")}</div>
        </div>
      </fieldset>
      <div className="max-w-md">
        <label htmlFor="device-mode" className={labelClass}>How the biometric device blocks a student</label>
        <select id="device-mode" className={inputClass} disabled={!canManage} value={policy.deviceMode} onChange={(e) => set("deviceMode", e.target.value as AccessPolicy["deviceMode"])}>
          <option value="delete">Remove from device, add back when allowed (how Forge worked before)</option>
          <option value="validity">Set a valid-from/to time on the device (keeps fingerprints; confirm with TimeWatch)</option>
          <option value="punch_only">Device follows fees only; flag punches outside class time</option>
        </select>
      </div>
      {canManage ? (
        <Button type="button" loading={busy} onClick={() => {
          setBusy(true);
          setError(null);
          api.savePolicy(version, policy)
            .then((saved) => { setPolicy(saved.policy); setVersion(saved.version); onSaved("Rules saved. Every student is re-checked within a few minutes."); })
            .catch((e) => setError(errorText(e, "Could not save rules.")))
            .finally(() => setBusy(false));
        }}>Save rules</Button>
      ) : <p className="text-xs text-[var(--color-text-secondary)]">Only branch admins and super admins can change these rules.</p>}
    </Card>
  );
}

function OverridesPanel({ api, onRevoked }: { api: Api; onRevoked: () => void }) {
  const [items, setItems] = useState<AccessOverrideRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.listOverrides().then(setItems).catch((e) => setError(errorText(e, "Could not load overrides."))), [api]);
  useEffect(() => { void load(); }, [load]);
  return (
    <Card className="space-y-3">
      <CardTitle>Active staff overrides</CardTitle>
      <Notice tone="error">{error}</Notice>
      {!items ? (
        <SkeletonLines label="Loading overrides" />
      ) : items.length ? (
        <ul className="divide-y divide-[var(--color-border)] text-sm">
          {items.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex items-center gap-2.5">
                <Avatar name={o.memberName ?? "Student"} />
                <span>
                  <span className="font-semibold">{o.memberName}</span> <span className="text-xs text-[var(--color-text-secondary)]">{o.memberCode}</span>
                  <span className="block text-xs text-[var(--color-text-secondary)]">{o.kind === "allow" ? "Allowed" : "Blocked"} until {o.endsAt ? when(o.endsAt) : "removed"} · {o.reason} · by {o.createdBy}</span>
                </span>
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={() => void api.revokeOverride(o.id).then(() => { onRevoked(); return load(); }).catch((e) => setError(errorText(e, "Could not end override.")))}>End now</Button>
            </li>
          ))}
        </ul>
      ) : <EmptyState title="No active overrides" />}
    </Card>
  );
}

function BranchesPanel({ api }: { api: Api }) {
  const { switchBranch } = useSession();
  const [items, setItems] = useState<AccessBranchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    api.listBranches().then((rows) => active && setItems(rows)).catch((e) => active && setError(errorText(e, "Could not load branches.")));
    return () => { active = false; };
  }, [api]);
  return (
    <Card className="space-y-3">
      <CardTitle>All branches</CardTitle>
      <Notice tone="error">{error}</Notice>
      <TableRegion label="All branches access summary">
        <table className="data-table w-full text-left text-sm">
          <thead>
            <tr><th className="py-2">Branch</th><th>Rules</th><th className="text-right">Allowed</th><th className="text-right">Blocked</th><th className="text-right">Fees overdue</th><th className="text-right">Overrides</th><th className="text-right">Devices</th><th></th></tr>
          </thead>
          <tbody>
            {(items ?? []).map((b) => (
              <tr key={b.id} className="stack-row">
                <td className="cell-primary py-2 font-semibold">{b.name}</td>
                <td data-label="Rules">{b.rulesEnabled ? "On" : "Off"}</td>
                <td data-label="Allowed" className="tabular-nums sm:text-right">{b.allowed}</td>
                <td data-label="Blocked" className="tabular-nums sm:text-right">{b.blocked}</td>
                <td data-label="Fees overdue" className="tabular-nums sm:text-right">{b.feeOverdue}</td>
                <td data-label="Overrides" className="tabular-nums sm:text-right">{b.manualAllow + b.manualBlock}</td>
                <td data-label="Devices" className="tabular-nums sm:text-right">{b.devices}{b.syncFailures ? ` (${b.syncFailures} failed)` : ""}</td>
                <td data-label="Action" className="sm:text-right">{b.isCurrent ? <span className="text-xs text-[var(--color-text-secondary)]">Current</span> : api.demo ? null : (
                  <Button type="button" size="sm" variant="ghost" onClick={() => void switchBranch(b.id).then(() => window.location.reload())}>Open</Button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
    </Card>
  );
}
