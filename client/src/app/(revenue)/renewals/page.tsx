"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SortableTh, useTableSort } from "@/components/ui/data-table-tools";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterBar, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter, useShownRows } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { diffDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";

interface RenewalCandidate {
  membershipId: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  startDate: string;
  endDate: string;
  status: string;
  openFollowUp: {
    id: string;
    outcome: string;
    note: string;
    followUpOn: string | null;
  } | null;
}

function formatStatusLabel(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
}

function ServerRenewalsView() {
  const { authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const renView = getSectionView("renewals");
  const [items, setItems] = useState<RenewalCandidate[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [manualWindowDays, setManualWindowDays] = useState<number | null>(null);
  const windowDays = manualWindowDays ?? (Number(renView.defaultFilter) || 14);
  const [followUpTarget, setFollowUpTarget] = useState<RenewalCandidate | null>(null);
  const [outcome, setOutcome] = useState("contacted");
  const [note, setNote] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [closePreviousOpen, setClosePreviousOpen] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const renewalAccessors = useMemo(
    () => ({
      memberName: (r: RenewalCandidate) => r.memberName,
      endDate: (r: RenewalCandidate) => r.endDate,
      status: (r: RenewalCandidate) => r.status,
    }),
    [],
  );
  const { sort: renSort, toggleSort: toggleRenSort, sortedRows: sortedRenewals } = useTableSort(items, renewalAccessors);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (!authenticated) return;
    const qs = new URLSearchParams({
      window: String(windowDays),
      limit: String(renView.pageSize),
    });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(
        `/api/v1/renewals?${qs.toString()}`,
      );
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load renewals.");
    }
  }, [apiFetch, authenticated, debouncedSearch, renView.pageSize, windowDays]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({
        window: String(windowDays),
        limit: String(renView.pageSize),
        cursor: nextCursor,
      });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(
        `/api/v1/renewals?${qs.toString()}`,
      );
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more renewals.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const qs = new URLSearchParams({
      window: String(windowDays),
      limit: String(renView.pageSize),
    });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: RenewalCandidate[]; nextCursor?: string | null }>(`/api/v1/renewals?${qs.toString()}`)
      .then(({ data }) => {
        if (active) {
          setItems(data.items);
          setNextCursor(data.nextCursor ?? null);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load renewals.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, renView.pageSize, windowDays]);

  const handleLogFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpTarget || submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/memberships/${followUpTarget.membershipId}/follow-ups`, {
        method: "POST",
        body: {
          outcome,
          note: note.trim(),
          followUpOn: followUpOn.trim() || null,
          closePreviousOpen,
        },
      });
      setNote("");
      setFollowUpOn("");
      setFollowUpTarget(null);
      setToastMsg("Renewal follow-up recorded.");
      await load();
    } catch (err) {
      setFormError(err instanceof ApiProblemError ? err.message : "Failed to record follow-up.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseFollowUp = async (membershipId: string, followUpId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/v1/memberships/${membershipId}/follow-ups/${followUpId}/close`, { method: "POST" });
      setToastMsg("Open follow-up closed.");
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to close follow-up.");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Renewals"
        subtitle="A daily follow-up queue for expired and expiring enrolments."
        actions={
          <ViewCustomizer
            sectionKey="renewals"
            title="Renewals"
            columns={[
              { id: "memberCode", label: "Student code" },
              { id: "expiry", label: "Expiry date" },
            ]}
          />
        }
      />

      <FilterBar
        active={Boolean(searchQuery.trim() || windowDays !== 14)}
        onClear={() => {
          setSearchQuery("");
          setManualWindowDays(14);
        }}
      >
        <SearchField
          label="Search renewals by student"
          placeholder="Search student name or code…"
          value={searchQuery}
          onChange={setSearchQuery}
        />
        <FilterSelect
          label="Window"
          value={String(windowDays)}
          neutral="14"
          onChange={(v) => setManualWindowDays(Number(v) || 14)}
        >
          <option value="7">+/- 7 days</option>
          <option value="14">+/- 14 days</option>
          <option value="30">+/- 30 days</option>
        </FilterSelect>
      </FilterBar>

      <Notice tone="error">{error}</Notice>

      {loading && items.length === 0 ? (
        <Card><SkeletonRows label="renewals due" rows={6} avatar /></Card>
      ) : items.length === 0 ? (
        <EmptyState
          icon={RefreshCw}
          title="No renewals currently due in this window."
          description="Try widening the window to 30 days to see upcoming expiries."
        />
      ) : (
        <Card className="space-y-3 p-0">
          <TableRegion label="Renewals due table">
            <table className="data-table data-table-flush rounds-top">
              <thead>
                <tr>
                  <SortableTh column="memberName" label="Student" sort={renSort} onToggle={toggleRenSort} className="col-sticky" />
                  {!renView.hiddenColumns.includes("expiry") ? (
                    <SortableTh column="endDate" label="Expiry" sort={renSort} onToggle={toggleRenSort} />
                  ) : null}
                  <SortableTh column="status" label="Status" sort={renSort} onToggle={toggleRenSort} />
                  <th className="cell-wide">Last follow-up</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedRenewals.map((r) => {
                  const cellPad = renView.density === "compact" ? "!py-2" : "!py-3.5";
                  return (
                    <tr key={r.membershipId} className="stack-row">
                      <td className={cn("cell-lead col-sticky", cellPad)}>
                        <div className="flex items-center gap-3">
                          <Avatar name={r.memberName} />
                          <div>
                            <Link href={`/members/${r.memberId}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                              {r.memberName}
                            </Link>
                            {!renView.hiddenColumns.includes("memberCode") ? (
                              <p className="font-mono text-xs text-[var(--color-text-secondary)]">{r.memberCode}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      {!renView.hiddenColumns.includes("expiry") ? (
                        <td className={cn("cell-figure tabular-nums text-xs text-[var(--color-text-primary)]", cellPad)}>
                          {r.endDate}
                        </td>
                      ) : null}
                      <td className={cn("cell-state", cellPad)}>
                        <StatusBadge tone={r.status === "active" ? "active" : "warning"} label={formatStatusLabel(r.status)} />
                      </td>
                      <td className={cn("cell-note text-xs text-[var(--color-text-secondary)]", cellPad)}>
                        {r.openFollowUp ? (
                          <span className="capitalize text-[var(--color-text-primary)]">
                            {r.openFollowUp.outcome.replaceAll("_", " ")}
                            {r.openFollowUp.followUpOn ? ` · ${r.openFollowUp.followUpOn}` : ""}
                          </span>
                        ) : (
                          "Not contacted"
                        )}
                      </td>
                      <td className={cn("cell-action text-right", cellPad)}>
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          {r.openFollowUp ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleCloseFollowUp(r.membershipId, r.openFollowUp!.id)}
                            >
                              Close follow-up
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setOutcome("contacted");
                              setNote("");
                              setFollowUpOn("");
                              setClosePreviousOpen(true);
                              setFormError(null);
                              setFollowUpTarget(r);
                            }}
                          >
                            Log follow-up
                          </Button>
                          <Button asChild variant="secondary" size="sm">
                            <Link href={`/members/${r.memberId}`}>Renew</Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
          <div className="px-5 pb-4">
            <ListFooter
              shown={items.length}
              hasMore={Boolean(nextCursor)}
              loading={loadingMore}
              onMore={() => void loadMore()}
              label="Load more renewals"
            />
          </div>
        </Card>
      )}

      <FormSheet
        open={Boolean(followUpTarget)}
        onOpenChange={(open) => {
          if (!open) setFollowUpTarget(null);
        }}
        title="Log follow-up"
        description={followUpTarget ? `${followUpTarget.memberName} (${followUpTarget.memberCode})` : undefined}
        error={formError}
      >
        <form onSubmit={(e) => void handleLogFollowUp(e)} className="space-y-4">
          <div>
            <label htmlFor="fu-outcome" className="mb-1 block text-xs font-medium">
              Outcome
            </label>
            <select
              id="fu-outcome"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              className="field w-full"
            >
              <option value="contacted">Contacted</option>
              <option value="will_renew">Will renew</option>
              <option value="declined">Declined</option>
              <option value="no_response">No response</option>
            </select>
          </div>
          <div>
            <label htmlFor="fu-date" className="mb-1 block text-xs font-medium">
              Follow-up date
            </label>
            <input
              id="fu-date"
              type="date"
              value={followUpOn}
              onChange={(e) => setFollowUpOn(e.target.value)}
              className="field w-full"
            />
          </div>
          <div>
            <label htmlFor="fu-note" className="mb-1 block text-xs font-medium">
              Note
            </label>
            <input
              id="fu-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Call outcome or renewal plan"
              className="field w-full"
            />
          </div>
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={closePreviousOpen}
              onChange={(e) => setClosePreviousOpen(e.target.checked)}
              className="h-4 w-4"
            />
            <span>Close previous open follow-up automatically</span>
          </label>
          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant="secondary" onClick={() => setFollowUpTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Save follow-up
            </Button>
          </div>
        </form>
      </FormSheet>

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

function DemoRenewalsView() {
  const { state, renewMembership } = useDemoStore();
  const { prefs } = useCustomization();
  const renView = prefs.views.renewals;
  const [manualWindowDays, setManualWindowDays] = useState<number | null>(null);
  const windowDays = manualWindowDays ?? (Number(renView.defaultFilter) || 14);
  const [searchQuery, setSearchQuery] = useState("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const due = state.memberships
    .filter((ms) => {
      if (ms.status !== "active" && ms.status !== "expired") return false;
      if (ms.cancelEffectiveDate) return false;
      if (state.memberships.some((other) => other.previousMembershipId === ms.id)) return false;
      const delta = diffDaysIso(ms.endDate, state.todayGymDay);
      return delta >= -windowDays && delta <= windowDays;
    })
    .filter((ms) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const member = state.members.find((m) => m.id === ms.memberId);
      return member
        ? `${member.firstName} ${member.lastName} ${member.memberCode}`.toLowerCase().includes(q)
        : false;
    });

  const { rows: visibleDue, footer } = useShownRows(due, Math.max(1, renView.pageSize));

  const demoRenAccessors = useMemo(
    () => ({
      memberName: (ms: (typeof visibleDue)[number]) => {
        const m = state.members.find((x) => x.id === ms.memberId);
        return m ? `${m.firstName} ${m.lastName}` : ms.memberId;
      },
      endDate: (ms: (typeof visibleDue)[number]) => ms.endDate,
      status: (ms: (typeof visibleDue)[number]) => ms.status,
    }),
    [state.members],
  );
  const { sort: demoRenSort, toggleSort: toggleDemoRenSort, sortedRows: sortedDemoDue } = useTableSort(
    visibleDue,
    demoRenAccessors,
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Renewals"
        subtitle={`A daily follow-up queue for expired and expiring enrolments (+/- ${windowDays}-day window).`}
        actions={
          <ViewCustomizer
            sectionKey="renewals"
            title="Renewals"
            columns={[
              { id: "memberCode", label: "Student code" },
              { id: "expiry", label: "Expiry date" },
            ]}
            filterOptions={[
              { value: "7", label: "+/- 7 days window" },
              { value: "14", label: "+/- 14 days window" },
              { value: "30", label: "+/- 30 days window" },
            ]}
            onApplyFilter={(f) => setManualWindowDays(Number(f) || 14)}
          />
        }
      />

      <FilterBar
        active={Boolean(searchQuery.trim() || windowDays !== 14)}
        onClear={() => {
          setSearchQuery("");
          setManualWindowDays(14);
        }}
      >
        <SearchField
          label="Search renewals by student"
          placeholder="Search student name or code…"
          value={searchQuery}
          onChange={setSearchQuery}
        />
        <FilterSelect
          label="Window"
          value={String(windowDays)}
          neutral="14"
          onChange={(v) => setManualWindowDays(Number(v) || 14)}
        >
          <option value="7">+/- 7 days</option>
          <option value="14">+/- 14 days</option>
          <option value="30">+/- 30 days</option>
        </FilterSelect>
      </FilterBar>

      <Notice tone="error">{errorMsg}</Notice>

      {due.length === 0 ? (
        <EmptyState
          icon={RefreshCw}
          title="No renewals currently due."
          description="Try widening the window or clearing your search."
        />
      ) : (
        <Card className="space-y-3 p-0">
          <TableRegion label="Renewals due table">
            <table className="data-table data-table-flush rounds-top">
              <thead>
                <tr>
                  <SortableTh column="memberName" label="Student" sort={demoRenSort} onToggle={toggleDemoRenSort} className="col-sticky" />
                  <th className="cell-wide">Enrolment</th>
                  {!renView.hiddenColumns.includes("expiry") ? (
                    <SortableTh column="endDate" label="Expiry" sort={demoRenSort} onToggle={toggleDemoRenSort} />
                  ) : null}
                  <SortableTh column="status" label="Status" sort={demoRenSort} onToggle={toggleDemoRenSort} />
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedDemoDue.map((ms) => {
                  const member = state.members.find((m) => m.id === ms.memberId);
                  const name = member ? `${member.firstName} ${member.lastName}` : ms.memberId;
                  const plan = state.plans.find((p) => p.versions.some((v) => v.id === ms.planVersionId));
                  const cellPad = renView.density === "compact" ? "!py-2" : "!py-3.5";
                  return (
                    <tr key={ms.id} className="stack-row">
                      <td className={cn("cell-lead col-sticky", cellPad)}>
                        <div className="flex items-center gap-3">
                          <Avatar name={name} />
                          <div>
                            <Link href={`/members/${ms.memberId}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                              {name}
                            </Link>
                            {!renView.hiddenColumns.includes("memberCode") && member?.memberCode ? (
                              <p className="font-mono text-xs text-[var(--color-text-secondary)]">{member.memberCode}</p>
                            ) : member?.email ? (
                              <p className="text-xs text-[var(--color-text-secondary)]">{member.email}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={cn("cell-detail text-xs font-medium text-[var(--color-text-primary)]", cellPad)}>
                        {plan?.name ?? "Plan"}
                      </td>
                      {!renView.hiddenColumns.includes("expiry") ? (
                        <td className={cn("cell-figure tabular-nums text-xs text-[var(--color-text-primary)]", cellPad)}>
                          {ms.endDate}
                        </td>
                      ) : null}
                      <td className={cn("cell-state", cellPad)}>
                        <StatusBadge tone={ms.status === "active" ? "active" : "warning"} label={formatStatusLabel(ms.status)} />
                      </td>
                      <td className={cn("cell-action text-right", cellPad)}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setErrorMsg(null);
                            const targetVersion = plan?.currentVersionId ?? ms.planVersionId;
                            const res = renewMembership({ membershipId: ms.id, planVersionId: targetVersion });
                            if (res.ok && res.data) {
                              setToastMsg(
                                `Renewed ${member?.firstName ?? ""} — invoice ${res.data.invoice.number} (${formatMoneyMinor(res.data.invoice.totalMinor, res.data.invoice.currency)}, open in Billing).`,
                              );
                            } else {
                              setErrorMsg(res.error ?? "Renewal failed.");
                            }
                          }}
                        >
                          Renew now
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
          <div className="px-5 pb-4">
            <ListFooter {...footer} label="Show more renewals" />
          </div>
        </Card>
      )}

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

export default function RenewalsPage() {
  return isDemoMode() ? <DemoRenewalsView /> : <ServerRenewalsView />;
}
