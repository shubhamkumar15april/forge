"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  CreditCard,
  FileText,
  Fingerprint,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SkeletonStats } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { TableRegion } from "@/components/ui/table-region";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { AnalyticsView } from "@/components/analytics/analytics-view";

interface InsightsSummary {
  period: string;
  fromDay: string;
  toDay: string;
  currency: string;
  netCashCollectedMinor: number;
  grossPaymentsMinor: number;
  refundsMinor: number;
  netExpensesMinor: number;
  checkInsCount: number;
  attendanceSeries: { day: string; count: number }[];
  source: string;
  limitations: string;
}

interface AttentionList {
  ruleLabel: string;
  overdueMaintenanceCount: number;
  openReconciliationIncidentsCount: number;
  dueLeadFollowUpsCount: number;
}

function DemoInsightsView({ tabs }: { tabs: React.ReactNode }) {
  const { state, getDerivedMemberStatus, getInvoiceOutstandingMinor } = useDemoStore();
  const activeMembers = state.members.filter((m) => getDerivedMemberStatus(m.id) === "active").length;
  const totalPaymentsMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) -
    state.refunds.reduce((s, r) => s + r.amountMinor, 0);
  const unpaidMinor = state.invoices
    .filter((i) => i.status !== "void")
    .reduce((s, i) => s + getInvoiceOutstandingMinor(i.id), 0);

  const dayCounts = new Map<string, number>();
  for (const a of state.attendance) {
    dayCounts.set(a.gymDay, (dayCounts.get(a.gymDay) ?? 0) + 1);
  }
  const series = Array.from(dayCounts.entries()).map(([day, count]) => ({ day, count }));
  const maxCount = Math.max(1, ...series.map((s) => s.count));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business insights"
        subtitle={`${state.todayGymDay} · Your business, at a glance`}
        actions={
          <Button asChild>
            <Link href="/members/new">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add student</span>
            </Link>
          </Button>
        }
      />
      {tabs}

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary">
          <Link href="/attendance">
            <Fingerprint className="h-4 w-4" aria-hidden="true" />
            <span>Open check-in desk</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/billing">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Collect payment</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/renewals">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Review renewals</span>
          </Link>
        </Button>
      </div>

      <section aria-label="Period metrics" className="stat-strip grid-cols-1 sm:grid-cols-3">
        <SummaryCard
          label="Active students"
          value={activeMembers}
          hint={`${state.members.length} total students · As recorded in Forge`}
          icon={Users}
        />
        <SummaryCard
          label="Net cash collected"
          value={formatMoneyMinor(totalPaymentsMinor, state.branch.currency)}
          hint="As recorded in Forge; demo workspace"
          icon={CreditCard}
        />
        <SummaryCard
          label="Outstanding payments"
          value={formatMoneyMinor(unpaidMinor, state.branch.currency)}
          hint="Unpaid invoices · demo records"
          tone={unpaidMinor > 0 ? "warning" : "neutral"}
          icon={Activity}
        />
      </section>

      <Card className="space-y-4">
        <CardTitle>Attendance breakdown</CardTitle>
        {series.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">No attendance recorded yet.</p>
        ) : (
          <>
            <div className="space-y-2" role="img" aria-label="Daily attendance bar chart">
              {series.map((pt) => (
                <div key={pt.day} className="flex items-center gap-3 text-xs">
                  <span className="w-24 shrink-0 font-mono">{pt.day}</span>
                  <div className="h-4 flex-1 rounded bg-[var(--color-bg-subtle)]">
                    <div
                      className="h-4 rounded bg-[var(--color-accent)]"
                      style={{ width: `${pt.count > 0 ? Math.max(4, Math.round((pt.count / maxCount) * 100)) : 0}%` }}
                    />
                  </div>
                  <span className="tabular-nums w-10 text-right font-semibold">{pt.count}</span>
                </div>
              ))}
            </div>
            <div tabIndex={0} role="region" aria-label="Daily check-ins data table container" className="max-h-72 overflow-auto">
              <table className="w-full text-left text-xs" aria-label="Daily check-ins data table">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-text-secondary)]">
                    <th className="py-1.5 pr-4">Day</th>
                    <th className="py-1.5">Check-ins</th>
                  </tr>
                </thead>
                <tbody>
                  {series.map((pt) => (
                    <tr key={pt.day} className="border-b border-[var(--color-border)]">
                      <td className="py-1.5 pr-4 font-mono">{pt.day}</td>
                      <td className="tabular-nums py-1.5 font-semibold">{pt.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function ServerInsightsView({ tabs }: { tabs: React.ReactNode }) {
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const insView = prefs.views.insights;
  const [periodOverride, setPeriodOverride] = useState<"7d" | "30d" | "90d" | "ytd" | null>(null);
  const period: "7d" | "30d" | "90d" | "ytd" =
    periodOverride ??
    (insView.defaultFilter === "7d" || insView.defaultFilter === "90d" || insView.defaultFilter === "ytd"
      ? insView.defaultFilter
      : "30d");
  const [summary, setSummary] = useState<InsightsSummary | null>(null);
  const [attention, setAttention] = useState<AttentionList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<InsightsSummary>(`/api/v1/insights/summary?period=${period}`),
      apiFetch<AttentionList>("/api/v1/insights/attention-list"),
    ])
      .then(([s, a]) => {
        if (!active) return;
        setSummary(s.data);
        setAttention(a.data);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load insights.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, period]);

  const maxCount = Math.max(1, ...(summary?.attendanceSeries.map((x) => x.count) ?? [1]));
  const totalOpenAttention =
    (attention?.overdueMaintenanceCount ?? 0) +
    (attention?.openReconciliationIncidentsCount ?? 0) +
    (attention?.dueLeadFollowUpsCount ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business insights"
        subtitle={
          summary ? `${summary.fromDay} to ${summary.toDay} · Your business, at a glance` : "Your business, at a glance"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-text-secondary)]">
              <span>Analysis period</span>
              <select
                aria-label="Insights period"
                value={period}
                onChange={(e) => setPeriodOverride(e.target.value as typeof period)}
                className="field field-sm w-auto"
              >
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="90d">Last 90 days</option>
                <option value="ytd">Financial YTD</option>
              </select>
            </label>
            <ViewCustomizer
              sectionKey="insights"
              title="Analytics"
              filterOptions={[
                { value: "7d", label: "Last 7 days" },
                { value: "30d", label: "Last 30 days" },
                { value: "90d", label: "Last 90 days" },
                { value: "ytd", label: "Financial YTD" },
              ]}
              onApplyFilter={(val) => {
                if (val === "7d" || val === "30d" || val === "90d" || val === "ytd") {
                  setPeriodOverride(val);
                }
              }}
            />
            <Button asChild>
              <Link href="/members/new">
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add student</span>
              </Link>
            </Button>
          </div>
        }
      />
      {tabs}

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary">
          <Link href="/attendance">
            <Fingerprint className="h-4 w-4" aria-hidden="true" />
            <span>Open check-in desk</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/billing">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Collect payment</span>
          </Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/renewals">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Review renewals</span>
          </Link>
        </Button>
      </div>

      <Notice tone="error">{error}</Notice>

      {!summary && !error ? (
        <div role="status" aria-label="Loading analytics">
          <span className="sr-only">Loading analytics…</span>
          <SkeletonStats stats={4} />
        </div>
      ) : null}

      {summary ? (
        <>
          <section aria-label="Period metrics" className="stat-strip grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryCard
              label="Net cash collected"
              value={formatMoneyMinor(summary.netCashCollectedMinor, summary.currency)}
              hint={summary.limitations}
              icon={CreditCard}
              href="/billing"
            />
            <SummaryCard
              label="Gross payments"
              value={formatMoneyMinor(summary.grossPaymentsMinor, summary.currency)}
              hint={`${summary.fromDay} to ${summary.toDay}`}
              icon={FileText}
              href="/billing"
            />
            <SummaryCard
              label="Net expenses"
              value={formatMoneyMinor(summary.netExpensesMinor, summary.currency)}
              hint="Source: expenses"
              icon={Activity}
              href="/expenses"
            />
            <SummaryCard
              label="Check-ins"
              value={summary.checkInsCount}
              hint="Source: attendance"
              icon={Fingerprint}
              href="/attendance"
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-5">
            {attention ? (
              <Card className="space-y-4 lg:col-span-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Operational Attention List</CardTitle>
                    <p className="text-xs text-[var(--color-text-secondary)]">{attention.ruleLabel}</p>
                  </div>
                  <span className="tabular-nums rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--color-accent-text)]">
                    {totalOpenAttention} open
                  </span>
                </div>

                <div className="divide-y divide-[var(--color-border)] text-sm">
                  <Link href="/assets" className="flex items-center justify-between gap-3 py-3 hover:text-[var(--color-accent-text)]">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]">
                        <Calendar className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-medium text-[var(--color-text-primary)]">Overdue maintenance</p>
                        <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                          {attention.overdueMaintenanceCount} due tasks
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  </Link>

                  <Link href="/admin/reconciliation" className="flex items-center justify-between gap-3 py-3 hover:text-[var(--color-accent-text)]">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]">
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-medium text-[var(--color-text-primary)]">Open reconciliation incidents</p>
                        <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                          {attention.openReconciliationIncidentsCount} ledger checks
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  </Link>

                  <Link href="/leads?followUpDue=true" className="flex items-center justify-between gap-3 pt-3 hover:text-[var(--color-accent-text)]">
                    <div className="flex items-center gap-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
                        <Users className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div>
                        <p className="font-medium text-[var(--color-text-primary)]">Due lead follow-ups</p>
                        <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                          {attention.dueLeadFollowUpsCount} prospects due today
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  </Link>
                </div>
              </Card>
            ) : null}

            <Card className="flex flex-col justify-between space-y-4 lg:col-span-2">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Business Insights</CardTitle>
                    <p className="text-xs text-[var(--color-text-secondary)]">Transparent signals from your records</p>
                  </div>
                  <Sparkles className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                </div>
                <span className="inline-block rounded-full border border-[var(--color-border)] bg-[var(--color-accent-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-accent-text)]">
                  Rule-based · AI not connected
                </span>
                <h3 className="font-display text-lg font-bold text-[var(--color-text-primary)]">
                  Keep your students connected
                </h3>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Deterministic counts based only on recorded attendance, invoices, and maintenance records.
                </p>
              </div>
              <div className="space-y-2">
                <Button asChild className="w-full">
                  <Link href="/members">
                    <span>Review student attendance</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Not a churn prediction. No automated messages are sent.
                </p>
              </div>
            </Card>
          </div>

          <Card className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>
                  Daily Check-ins ({summary.fromDay} to {summary.toDay})
                </CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">{summary.source}</p>
              </div>
              <Link href="/reports" className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline">
                <span>Reports</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            {summary.attendanceSeries.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No attendance recorded in this period.</p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2" role="img" aria-label="Daily attendance bar chart">
                  {summary.attendanceSeries.map((pt) => (
                    <div key={pt.day} className="flex items-center gap-3 text-xs">
                      <span className="w-24 shrink-0 font-mono">{pt.day}</span>
                      <div className="h-5 flex-1 rounded bg-[var(--color-bg-subtle)]">
                        <div
                          className="h-5 rounded bg-[var(--color-accent)]"
                          style={{ width: `${pt.count > 0 ? Math.max(4, Math.round((pt.count / maxCount) * 100)) : 0}%` }}
                        />
                      </div>
                      <span className="tabular-nums w-10 text-right font-semibold">{pt.count}</span>
                    </div>
                  ))}
                </div>
                <TableRegion label="Daily check-ins data table container" className="max-h-72">
                  <table className="data-table w-full text-left text-xs" aria-label="Daily check-ins data table">
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th className="text-right">Check-ins</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.attendanceSeries.slice(0, insView.pageSize).map((pt) => (
                        <tr key={pt.day}>
                          <td className={`${insView.density === "compact" ? "py-1" : "py-1.5"} font-mono`}>{pt.day}</td>
                          <td className={`tabular-nums ${insView.density === "compact" ? "py-1" : "py-1.5"} text-right font-semibold`}>{pt.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableRegion>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}

type Tab = "trends" | "daily";

export default function InsightsPage() {
  const [tab, setTab] = useState<Tab>("trends");
  const tabs = (
    <div role="tablist" aria-label="Analytics" className="tab-bar">
      {([["trends", "Trends"], ["daily", "Daily figures"]] as const).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`insights-${key}`}
          aria-controls="insights-panel"
          aria-selected={tab === key}
          aria-current={tab === key ? "true" : undefined}
          onClick={() => setTab(key)}
          className="tab-link shrink-0"
        >
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <div id="insights-panel" role="tabpanel" aria-labelledby={`insights-${tab}`} className="space-y-4">
      {tab === "trends" ? (
        <>
          <PageHeader title="Analytics" subtitle="How the academy is doing over time" />
          {tabs}
          <AnalyticsView />
        </>
      ) : isDemoMode() ? (
        <DemoInsightsView tabs={tabs} />
      ) : (
        <ServerInsightsView tabs={tabs} />
      )}
    </div>
  );
}
