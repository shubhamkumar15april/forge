"use client";

import { branchDay } from "@/lib/branch-day";
import React, { useCallback, useEffect, useState } from "react";
import { Plus, Users } from "lucide-react";
import { BatchDetails } from "@/components/batches/batch-details";
import { BatchForm } from "@/components/batches/batch-form";
import { DanceLists } from "@/components/batches/dance-lists";
import { errorText, feeText, mutedClass, schedule, type FeeOption, type TrainerOption } from "@/components/batches/shared";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { CapacityBar } from "@/components/ui/capacity-bar";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useDanceApi, type BatchDetail, type BatchSummary, type DanceLevel, type DanceStyle } from "@/lib/dance/dance-api";

interface PlanRow { id: string; name: string; active: boolean; versions: { id: string; priceMinor: number; durationDays: number; currency: string; effectiveFrom: string }[] }

export default function BatchesPage() {
  const api = useDanceApi();
  const { user, authenticated, apiFetch, branchCurrency, branchTimeZone } = useSession();
  const { state: demoState } = useDemoStore();
  const me = api.demo ? { role: demoState.activeRole } : user;
  const canManage = can(me, "batches.manage");
  const canDesk = can(me, "classes.manage");
  const canSeeFees = can(me, "plans.view");
  const canSeeInstructors = can(me, "instructors.view");
  const currency = branchCurrency ?? "INR";

  const [styles, setStyles] = useState<DanceStyle[]>([]);
  const [levels, setLevels] = useState<DanceLevel[]>([]);
  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  const [serverTrainers, setServerTrainers] = useState<TrainerOption[]>([]);
  const [serverFees, setServerFees] = useState<FeeOption[]>([]);
  const [selected, setSelected] = useState<BatchDetail | null>(null);
  /** The form is open for a new batch (null) or an existing one. */
  const [editing, setEditing] = useState<{ batch: BatchSummary | null } | null>(null);
  const [lists, setLists] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const trainers: TrainerOption[] = api.demo ? demoState.trainers : serverTrainers;
  const fees: FeeOption[] = api.demo
    ? demoState.plans.filter((p) => p.active).flatMap((p) => {
      const v = p.versions.find((item) => item.id === p.currentVersionId);
      return v ? [{ id: p.id, name: p.name, versionId: v.id, priceMinor: v.priceMinor, days: v.durationDays, currency: v.currency }] : [];
    })
    : serverFees;

  const reload = useCallback(async () => {
    const [s, l, b] = await Promise.all([api.listStyles(), api.listLevels(), api.listBatches()]);
    setStyles(s);
    setLevels(l);
    setBatches(b);
  }, [api]);

  const loadChoices = useCallback(async () => {
    if (api.demo) return;
    if (canSeeInstructors) {
      const { data } = await apiFetch<{ items: TrainerOption[] }>("/api/v1/trainers", { fresh: true });
      setServerTrainers(data.items.filter((t) => t.status !== "inactive"));
    }
    if (canSeeFees) {
      const { data } = await apiFetch<{ items: PlanRow[] }>("/api/v1/plans", { fresh: true });
      // Prices start on the academy's date, which may be a day ahead of this computer's.
      const today = branchDay(branchTimeZone);
      setServerFees(data.items.filter((p) => p.active).flatMap((p) => {
        const v = p.versions.filter((item) => item.effectiveFrom.slice(0, 10) <= today).at(-1);
        return v ? [{ id: p.id, name: p.name, versionId: v.id, priceMinor: v.priceMinor, days: v.durationDays, currency: v.currency }] : [];
      }));
    }
  }, [api, apiFetch, branchTimeZone, canSeeFees, canSeeInstructors]);

  useEffect(() => {
    if (!api.demo && !authenticated) return;
    void Promise.resolve().then(reload).catch((e) => setError(errorText(e, "Could not load batches.")));
    void Promise.resolve().then(loadChoices).catch(() => {});
  }, [api, authenticated, reload, loadChoices]);

  const open = async (id: string) => {
    setError(null);
    try {
      setSelected(await api.getBatch(id));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const changed = async (message: string) => {
    setError(null);
    setNotice(message);
    await reload();
    if (selected) setSelected(await api.getBatch(selected.id));
  };

  const tidy = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const shown = (batches ?? []).filter((b) => showClosed || b.status !== "archived");
  const closed = (batches ?? []).filter((b) => b.status === "archived").length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Batches"
        subtitle="Your weekly classes"
        actions={canManage && !editing ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setLists(!lists)}>Styles and levels</Button>
            <Button type="button" onClick={() => { setNotice(null); setEditing({ batch: null }); }}>
              <Plus className="size-4" aria-hidden="true" /> New batch
            </Button>
          </div>
        ) : null}
      />

      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{notice}</Notice>

      {editing ? (
        <BatchForm key={editing.batch?.id ?? "new"} batch={editing.batch} styles={styles} levels={levels} batches={batches ?? []}
          trainers={trainers} fees={fees} currency={currency} canSeeFees={canSeeFees}
          canAddFee={!api.demo && can(me, "plans.manage")} canAddInstructor={!api.demo && can(me, "instructors.manage")}
          onCancel={() => setEditing(null)}
          onListsChanged={() => void loadChoices().catch(() => {})}
          onSaved={(message) => {
            setEditing(null);
            void changed(message).catch((e) => setError(errorText(e)));
          }} />
      ) : (
        <>
          {lists ? (
            <DanceLists styles={styles} levels={levels} busy={busy} onClose={() => setLists(false)}
              onStyle={(style, patch) => void tidy(() => api.updateStyle(style, patch))}
              onLevel={(level, patch) => void tidy(() => api.updateLevel(level, patch))} />
          ) : null}
          <div className={`grid items-start gap-4 ${selected ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]" : ""}`}>
            <div className="space-y-3">
              {batches === null ? <Card><SkeletonLines label="batches" lines={4} /></Card>
                : !shown.length ? (
                  <Card><p className="text-sm text-[var(--color-text-secondary)]">No batches yet. {canManage ? "Press New batch to make your first one." : "Ask a branch admin to create batches."}</p></Card>
                ) : (
                  <ul aria-label="Batches" className={`grid gap-3 sm:grid-cols-2 ${selected ? "" : "xl:grid-cols-3"}`}>
                    {shown.map((b) => (
                      <li key={b.id}>
                        <button type="button" onClick={() => void open(b.id)} aria-current={selected?.id === b.id ? "true" : undefined} className="h-full w-full text-left">
                          <Card className={`h-full space-y-2 border-l-4 hover:bg-[var(--color-bg-hover)] ${selected?.id === b.id ? "bg-[var(--color-accent-soft)]" : ""}`}
                            style={{ borderLeftColor: b.styleColor ?? "var(--color-accent)" }}>
                            <span className="flex items-start justify-between gap-2">
                              <span className="text-sm font-bold">{b.name}</span>
                              {b.status === "active" ? null : <StatusBadge tone="neutral" label={b.status === "archived" ? "Closed" : "Paused"} />}
                            </span>
                            <span className="block text-sm">{schedule(b)}</span>
                            <span className={`block ${mutedClass}`}>{[b.styleName, b.levelName ?? "All levels", b.ageGroup].filter(Boolean).join(" · ")}</span>
                            <span className={`block ${mutedClass}`}>{[b.instructorName ?? "No instructor yet", b.room].filter(Boolean).join(" · ")}</span>
                            <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-semibold">
                              <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums"><Users className="size-3.5" aria-hidden="true" />{b.activeStudents} of {b.capacity} students</span>
                              {b.feeMinor != null && b.feeDays ? <span className="whitespace-nowrap">{feeText(b.feeMinor, b.feeDays, b.feeCurrency ?? currency)}</span> : null}
                            </span>
                            <CapacityBar booked={b.activeStudents} capacity={b.capacity} />
                          </Card>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              {closed ? (
                <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={() => setShowClosed(!showClosed)}>
                  {showClosed ? "Hide closed batches" : `Show closed batches (${closed})`}
                </button>
              ) : null}
            </div>
            {selected ? (
              <div className="order-first lg:order-none">
                <BatchDetails key={selected.id} batch={selected} canManage={canManage} canDesk={canDesk} canChat={can(me, "chat.view")} canBill={can(me, "students.enrol")}
                  onEdit={() => { setNotice(null); setEditing({ batch: selected }); }} onClose={() => setSelected(null)}
                  onChanged={changed} onError={setError} />
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
