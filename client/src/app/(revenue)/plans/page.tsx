"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Layers, Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EditModeSwitch, useEditMode } from "@/components/ui/edit-mode";
import { EmptyState } from "@/components/ui/empty-state";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter, useShownRows } from "@/components/ui/list-footer";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StatusBadge } from "@/components/ui/status-badge";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { branchDay } from "@/lib/branch-day";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";
import { can } from "@/lib/access/permissions";

type PlansLayout = "cards" | "table";
const LAYOUTS = [
  { value: "cards", label: "Cards" },
  { value: "table", label: "Table" },
] as const;

interface PlanVersionDisplay {
  id: string;
  versionNo: number;
  durationDays: number;
  priceMinor: number;
  currency: string;
  freezeAllowed: boolean;
  maxFreezeDays: number;
}

interface PlanDisplayItem {
  id: string;
  name: string;
  description: string;
  active: boolean;
  current: PlanVersionDisplay | undefined;
}

interface ServerPlanItem {
  id: string;
  name: string;
  description: string;
  active: boolean;
  versions: (PlanVersionDisplay & { effectiveFrom: string })[];
}

function PlansViewBody({
  plans,
  canManage,
  currency,
  planView,
  onCreate,
  onNewVersion,
  onArchive,
}: {
  plans: PlanDisplayItem[];
  canManage: boolean;
  currency: string;
  planView: { pageSize: number; density: string; hiddenColumns: string[] };
  onCreate: (draft: {
    name: string;
    description: string;
    durationDays: number;
    priceRupees: string;
    maxFreezeDays: number;
  }) => Promise<string | null>;
  onNewVersion: (plan: PlanDisplayItem, current: PlanVersionDisplay) => Promise<void>;
  onArchive: (plan: PlanDisplayItem) => Promise<void>;
}) {
  const editMode = useEditMode();
  const [layout, setLayout] = useState<PlansLayout>("cards");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [durationDays, setDurationDays] = useState(30);
  const [priceRupees, setPriceRupees] = useState("3000");
  const [maxFreezeDays, setMaxFreezeDays] = useState(7);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<PlanDisplayItem | null>(null);

  const editing = canManage && editMode.on;
  const activeLayout: PlansLayout = layout;
  const { rows: visiblePlans, footer } = useShownRows(plans, Math.max(1, planView.pageSize));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const err = await onCreate({ name, description, durationDays, priceRupees, maxFreezeDays });
      if (err) {
        setFormError(err);
        return;
      }
      setName("");
      setDescription("");
      setCreating(false);
      setToastMsg("Plan created with version v1.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fee Plans"
        subtitle="Price changes create new immutable plan versions without altering past invoices"
        actions={
          <>
            <SegmentedControl label="Plan layout" value={activeLayout} options={LAYOUTS} onChange={setLayout} />
            {canManage ? <EditModeSwitch mode={editMode} label="Edit prices" /> : null}
            <ViewCustomizer
              sectionKey="plans"
              title="Plans"
              columns={[
                { id: "description", label: "Description" },
                { id: "freezeRule", label: "Version & freeze limit" },
              ]}
            />
            {canManage ? (
              <Button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setCreating(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New plan</span>
              </Button>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{errorMsg}</Notice>

      {plans.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No fee plans created yet."
          description={
            canManage
              ? "Use New plan to add your first fee plan."
              : "Ask a Super admin account to configure branch plans."
          }
          action={
            canManage ? (
              <Button type="button" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New plan</span>
              </Button>
            ) : undefined
          }
        />
      ) : activeLayout === "table" ? (
        <Card className="space-y-3 p-0">
          <TableRegion label="Fee plans table">
            <table className="data-table data-table-flush rounds-top">
              <thead>
                <tr>
                  <th>Plan</th>
                  {!planView.hiddenColumns.includes("description") ? <th className="cell-wide">Description</th> : null}
                  <th>Status</th>
                  {!planView.hiddenColumns.includes("freezeRule") ? <th className="cell-wide">Version &amp; freeze</th> : null}
                  <th className="text-right">Price</th>
                  {editing ? <th className="text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {visiblePlans.map((plan) => (
                  <tr key={plan.id} className="stack-row">
                    <td className="cell-lead font-semibold text-[var(--color-text-primary)]">{plan.name}</td>
                    {!planView.hiddenColumns.includes("description") ? (
                      <td className="cell-wide cell-detail text-xs text-[var(--color-text-secondary)]">
                        {plan.description || "—"}
                      </td>
                    ) : null}
                    <td className="cell-state">
                      <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
                    </td>
                    {!planView.hiddenColumns.includes("freezeRule") ? (
                      <td className="cell-wide cell-note text-xs text-[var(--color-text-secondary)] tabular-nums">
                        {plan.current
                          ? `v${plan.current.versionNo} · Max freeze: ${plan.current.freezeAllowed ? `${plan.current.maxFreezeDays}d` : "None"}`
                          : "—"}
                      </td>
                    ) : null}
                    <td className="cell-figure text-right font-semibold tabular-nums">
                      {plan.current
                        ? `${formatMoneyMinor(plan.current.priceMinor, plan.current.currency)} / ${plan.current.durationDays}d`
                        : "—"}
                    </td>
                    {editing ? (
                      <td data-label="Actions" className="cell-action text-right whitespace-nowrap">
                        {plan.active && plan.current ? (
                          <div className="inline-flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                const current = plan.current!;
                                setErrorMsg(null);
                                void onNewVersion(plan, current)
                                  .then(() => setToastMsg(`Created immutable v${current.versionNo + 1} for ${plan.name}.`))
                                  .catch((err) => setErrorMsg(err instanceof Error ? err.message : "Failed."));
                              }}
                            >
                              +100 {plan.current.currency}
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setArchiveTarget(plan)}>
                              Archive
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--color-text-secondary)]">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <div className="px-5 pb-4">
            <ListFooter {...footer} label="Show more plans" />
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            {visiblePlans.map((plan) => {
              const current = plan.current;
              return (
                <Card
                  key={plan.id}
                  className={cn("flex flex-col justify-between", planView.density === "compact" ? "space-y-2 p-4" : "space-y-4")}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle>{plan.name}</CardTitle>
                      <StatusBadge tone={plan.active ? "active" : "neutral"} label={plan.active ? "Active" : "Archived"} />
                    </div>
                    {!planView.hiddenColumns.includes("description") ? (
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{plan.description}</p>
                    ) : null}
                    {current ? (
                      <p className="tabular-nums mt-3 text-lg font-bold">
                        {formatMoneyMinor(current.priceMinor, current.currency)} · {current.durationDays} days
                      </p>
                    ) : null}
                    {!planView.hiddenColumns.includes("freezeRule") ? (
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                        Version v{current?.versionNo} · Max freeze: {current?.freezeAllowed ? `${current.maxFreezeDays}d` : "None"}
                      </p>
                    ) : null}
                  </div>

                  {editing && plan.active && current ? (
                    <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setErrorMsg(null);
                          void onNewVersion(plan, current)
                            .then(() => setToastMsg(`Created immutable v${current.versionNo + 1} for ${plan.name}.`))
                            .catch((err) => setErrorMsg(err instanceof Error ? err.message : "Failed."));
                        }}
                      >
                        +100 {current.currency} new version
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setArchiveTarget(plan)}>
                        Archive
                      </Button>
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </div>
          <ListFooter {...footer} label="Show more plans" />
        </div>
      )}

      {canManage ? (
        <FormSheet
          open={creating}
          onOpenChange={setCreating}
          title="Create new plan"
          description="Adds version v1 immediately. Past invoices keep their original price."
          error={formError}
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="plan-name" className="mb-1 block text-xs font-medium">
                Plan name <RequiredMark />
              </label>
              <input
                id="plan-name"
                aria-label="Plan name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Monthly Contemporary"
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="plan-desc" className="mb-1 block text-xs font-medium">
                Plan description
              </label>
              <input
                id="plan-desc"
                aria-label="Plan description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="30-day full access"
                className="field w-full"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="plan-days" className="mb-1 block text-xs font-medium">
                  Duration days <RequiredMark />
                </label>
                <WholeNumberInput
                  id="plan-days"
                  aria-label="Duration days"
                  unit="days"
                  value={String(durationDays)}
                  onValueChange={(v) => setDurationDays(v === "" ? 1 : Math.max(1, Number(v)))}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="plan-price" className="mb-1 block text-xs font-medium">
                  Price ({currency}) <RequiredMark />
                </label>
                <MoneyInput
                  id="plan-price"
                  aria-label={`Price ${currency}`}
                  symbol={currency === "INR" ? "₹" : ""}
                  value={priceRupees}
                  onValueChange={setPriceRupees}
                />
              </div>
            </div>
            <div>
              <label htmlFor="plan-freeze" className="mb-1 block text-xs font-medium">
                Max freeze days
              </label>
              <WholeNumberInput
                id="plan-freeze"
                aria-label="Max freeze days"
                unit="days"
                value={String(maxFreezeDays)}
                onValueChange={(v) => setMaxFreezeDays(v === "" ? 0 : Math.min(30, Number(v)))}
                className="field w-full"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create plan
              </Button>
            </div>
          </form>
        </FormSheet>
      ) : null}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
        title="Archive fee plan?"
        description={archiveTarget ? `Archive "${archiveTarget.name}"?` : ""}
        consequence="Past invoices and active enrolments stay intact, but new students cannot pick this plan."
        confirmLabel="Archive plan"
        onConfirm={() => {
          if (!archiveTarget) return;
          const target = archiveTarget;
          setArchiveTarget(null);
          setErrorMsg(null);
          void onArchive(target)
            .then(() => setToastMsg(`Archived ${target.name}.`))
            .catch((err) => setErrorMsg(err instanceof Error ? err.message : "Archive failed."));
        }}
      />

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

function ServerPlansView() {
  const { user, authenticated, branchTimeZone, branchCurrency, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const planView = getSectionView("plans");
  const [plans, setPlans] = useState<ServerPlanItem[]>([]);
  const currency = branchCurrency || "INR";
  const gymDay = branchDay(branchTimeZone);

  const loadPlans = useCallback(async () => {
    try {
      const { data } = await apiFetch<{ items: ServerPlanItem[] }>("/api/v1/plans");
      setPlans(data.items);
    } catch {
      // ignore
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    apiFetch<{ items: ServerPlanItem[] }>("/api/v1/plans")
      .then(({ data }) => {
        if (!active) return;
        setPlans(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const items: PlanDisplayItem[] = plans.map((plan) => ({
    id: plan.id,
    name: plan.name,
    description: plan.description,
    active: plan.active,
    current: plan.versions[plan.versions.length - 1],
  }));

  return (
    <PlansViewBody
      plans={items}
      canManage={can(user, "plans.manage")}
      currency={currency}
      planView={planView}
      onCreate={async ({ name, description, durationDays, priceRupees, maxFreezeDays }) => {
        try {
          await apiFetch("/api/v1/plans", {
            method: "POST",
            body: {
              name: name.trim(),
              description: description.trim(),
              durationDays,
              priceMinor: Math.round(Number(priceRupees) * 100),
              currency,
              freezeAllowed: maxFreezeDays > 0,
              maxFreezeDays,
              effectiveFrom: gymDay,
            },
          });
          await loadPlans();
          return null;
        } catch (err) {
          return err instanceof ApiProblemError ? err.message : "Failed to create plan.";
        }
      }}
      onNewVersion={async (plan, current) => {
        await apiFetch(`/api/v1/plans/${plan.id}/versions`, {
          method: "POST",
          body: {
            durationDays: current.durationDays,
            priceMinor: current.priceMinor + 10000,
            currency: current.currency,
            freezeAllowed: current.freezeAllowed,
            maxFreezeDays: current.maxFreezeDays,
            effectiveFrom: gymDay,
          },
        });
        await loadPlans();
      }}
      onArchive={async (plan) => {
        await apiFetch(`/api/v1/plans/${plan.id}/archive`, { method: "POST" });
        await loadPlans();
      }}
    />
  );
}

function DemoPlansView() {
  const { state, createPlan, createPlanVersion, archivePlan } = useDemoStore();
  const { prefs } = useCustomization();
  const planView = prefs.views.plans;

  const items: PlanDisplayItem[] = state.plans.map((plan) => ({
    id: plan.id,
    name: plan.name,
    description: plan.description,
    active: plan.active,
    current: plan.versions.find((v) => v.id === plan.currentVersionId),
  }));

  return (
    <PlansViewBody
      plans={items}
      canManage={state.activeRole === "owner"}
      currency={state.branch.currency}
      planView={planView}
      onCreate={async ({ name, description, durationDays, priceRupees, maxFreezeDays }) => {
        const res = createPlan({
          name,
          description,
          durationDays,
          priceMinor: Math.round(Number(priceRupees) * 100),
          freezeAllowed: maxFreezeDays > 0,
          maxFreezeDays,
        });
        return res.ok ? null : res.error ?? "Failed.";
      }}
      onNewVersion={async (plan, current) => {
        createPlanVersion({
          planId: plan.id,
          durationDays: current.durationDays,
          priceMinor: current.priceMinor + 10000,
          freezeAllowed: current.freezeAllowed,
          maxFreezeDays: current.maxFreezeDays,
        });
      }}
      onArchive={async (plan) => {
        archivePlan(plan.id);
      }}
    />
  );
}

export default function PlansPage() {
  return isDemoMode() ? <DemoPlansView /> : <ServerPlansView />;
}
