"use client";

import React, { useEffect, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonCards } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { ColumnChart, HeatMap, LineChart, RankedBars, type Point } from "@/components/analytics/charts";
import { demoAnalytics } from "@/demo/analytics";
import { share, type Analytics } from "@/lib/analytics";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { changeSince, compactMoney, type Change } from "@/lib/chart-scale";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMounted } from "@/lib/use-mounted";

const PERIODS = [["30d", "30 days"], ["90d", "3 months"], ["12m", "12 months"]] as const;
const BLUE = "var(--color-chart-1)";
const ORANGE = "var(--color-chart-2)";
const GREEN = "var(--color-chart-3)";
const GREY = "var(--color-border-strong)";

function Tile({ label, value, valueTitle, note, change, href }: { label: string; value: string; valueTitle?: string; note?: string; change?: Change | null; href?: string }) {
  const tone = change?.good === true ? "text-[var(--color-success-text)]" : change?.good === false ? "text-[var(--color-danger-text)]" : "text-[var(--color-text-secondary)]";
  return (
    <SummaryCard
      label={label}
      value={value}
      valueTitle={valueTitle}
      href={href}
      hint={
        change || note ? (
          <span className="flex flex-col gap-0.5">
            {change ? <span className={tone}>{change.text}</span> : null}
            {note ? <span>{note}</span> : null}
          </span>
        ) : undefined
      }
    />
  );
}

function Panel({ title, note, children, className }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("min-w-0 space-y-3", className)}>
      <div><CardTitle>{title}</CardTitle>{note ? <p className="text-xs text-[var(--color-text-secondary)]">{note}</p> : null}</div>
      {children}
    </Card>
  );
}
const Nothing = ({ children }: { children: string }) => <p className="py-6 text-center text-xs text-[var(--color-text-secondary)]">{children}</p>;

function bucketNames(start: string, step: Analytics["step"]): { label: string; detail: string } {
  const date = new Date(`${start}T12:00:00Z`);
  const text = (options: Intl.DateTimeFormatOptions) => date.toLocaleDateString("en-IN", { timeZone: "UTC", ...options });
  if (step === "month") return { label: text({ month: "short" }), detail: text({ month: "long", year: "numeric" }) };
  const day = text({ day: "numeric", month: "short" });
  return { label: day, detail: step === "week" ? `Week from ${day}` : text({ weekday: "short", day: "numeric", month: "short" }) };
}

function Report({ data }: { data: Analytics }) {
  const { totals: t, before: b, currency } = data;
  const money = (minor: number) => formatMoneyMinor(minor, currency);
  const short = (minor: number) => compactMoney(minor, currency);
  const points = (values: (s: Analytics["series"][number]) => number[]): Point[] => data.series.map((s) => ({ ...bucketNames(s.start, data.step), values: values(s) }));
  const count = (n: number) => String(Math.round(n * 10) / 10);
  const people = (n: number) => `${n} ${n === 1 ? "student" : "students"}`;
  if (!t || !data.series.length) return <Card><Nothing>The first figures are ready within half an hour of the first payment or check-in.</Nothing></Card>;
  const renewed = share(t.renewed, t.ended);
  const joined = share(t.joined, t.leads);
  return (
    <div className="space-y-4">
      <section aria-label="Key figures" className="stat-strip grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {data.money ? (
          <>
            <Tile label="Collected" value={short(t.collected)} valueTitle={money(t.collected)} change={changeSince(t.collected, b?.collected, "good")} note={t.collected ? `${share(t.online, t.collected)}% paid online` : undefined} href="/billing" />
            <Tile label="Spent" value={short(t.spent)} valueTitle={money(t.spent)} change={changeSince(t.spent, b?.spent, "bad")} note={t.refunded ? `${short(t.refunded)} refunded too` : undefined} href="/expenses" />
            <Tile label="Overdue fees" value={short(data.overdue?.amount ?? 0)} valueTitle={money(data.overdue?.amount ?? 0)} note={`${people(data.overdue?.students ?? 0)}, as of today`} href="/billing" />
          </>
        ) : null}
        <Tile label="Active students" value={String(data.activeStudents ?? 0)} change={changeSince(data.activeStudents, data.activeBefore, "good")} note={`${t.newStudents} new`} href="/members" />
        <Tile label="Renewed" value={renewed === null ? "None due" : `${renewed}%`} note={renewed === null ? undefined : `${t.renewed ?? 0} of ${t.ended ?? 0} that ended. ${(t.ended ?? 0) - (t.renewed ?? 0)} left.`} href="/renewals" />
        <Tile label="Enquiries joined" value={joined === null ? "None yet" : `${joined}%`} note={joined === null ? undefined : `${t.joined} of ${t.leads}`} href="/leads" />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {data.money ? (
          <>
            <Panel title="Money in and out" note={`${money(t.collected - t.refunded - t.spent)} left after refunds, expenses and stock`}>
              <ColumnChart label={`Collected ${money(t.collected)} and spent ${money(t.spent)} over the period`} points={points((s) => [s.collected, s.spent])} format={money} axis={short}
                series={[{ name: "Collected", color: BLUE }, { name: "Spent", color: ORANGE }]} />
            </Panel>
            <Panel title="Fees due" note={t.due ? `${share(t.duePaid, t.due)}% of the fees that fell due are paid` : "By the day each fee fell due"}>
              <ColumnChart stacked label={`${money(t.duePaid)} of ${money(t.due)} due is paid`} points={points((s) => [s.duePaid, Math.max(0, s.due - s.duePaid)])} format={money} axis={short}
                series={[{ name: "Paid", color: GREEN }, { name: "Not paid yet", color: GREY }]} />
            </Panel>
            <Panel title="Collected by batch" note="A fee counts for the batch the student is in">
              {data.byBatch.length ? <RankedBars label="Collected by batch" rows={data.byBatch} format={money} /> : <Nothing>No fees collected in this period.</Nothing>}
            </Panel>
            <Panel title="Collected by dance style">
              {data.byStyle.length ? <RankedBars label="Collected by dance style" rows={data.byStyle} format={money} /> : <Nothing>No fees collected in this period.</Nothing>}
            </Panel>
          </>
        ) : null}
        <Panel title="Active students">
          <LineChart label={`${data.activeStudents ?? 0} active students now`} points={points((s) => [s.active])} format={(n) => String(n)} axis={count} series={[{ name: "Active", color: BLUE }]} />
        </Panel>
        <Panel title="When students come">
          {data.hours.length ? <HeatMap hours={data.hours} /> : <Nothing>No check-ins in this period.</Nothing>}
        </Panel>
      </div>

      {data.branches && data.money ? (
        <Panel title="Branches">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-left text-xs">
              <thead className="text-[var(--color-text-secondary)]"><tr><th className="py-1.5 pr-3 font-medium">Branch</th><th className="py-1.5 pr-3 text-right font-medium">Collected</th><th className="py-1.5 pr-3 text-right font-medium">Spent</th><th className="py-1.5 pr-3 text-right font-medium">Left</th><th className="py-1.5 text-right font-medium">Active students</th></tr></thead>
              <tbody className="divide-y divide-[var(--color-border)] tabular-nums">
                {data.branches.map((x) => (
                  <tr key={x.id}><td className="py-2 pr-3 font-medium">{x.name}</td><td className="py-2 pr-3 text-right">{formatMoneyMinor(x.collected, x.currency)}</td><td className="py-2 pr-3 text-right">{formatMoneyMinor(x.spent, x.currency)}</td><td className="py-2 pr-3 text-right font-semibold">{formatMoneyMinor(x.collected - x.spent, x.currency)}</td><td className="py-2 text-right">{x.active}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <details className="text-xs">
        <summary className="cursor-pointer font-medium text-[var(--color-accent-text)]">Show the charts as a table</summary>
        <Card className="mt-2 max-h-96 overflow-auto">
          <table className="w-full min-w-[34rem] text-left text-xs">
            <thead className="text-[var(--color-text-secondary)]"><tr><th className="py-1.5 pr-3 font-medium">{data.step === "day" ? "Day" : data.step === "week" ? "Week" : "Month"}</th>{(data.money ? ["Collected", "Spent", "Fees due", "Of those paid"] : []).concat("Active students").map((h) => <th key={h} className="py-1.5 pr-3 text-right font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-[var(--color-border)] tabular-nums">
              {data.series.map((s) => (
                <tr key={s.start}><td className="py-1.5 pr-3">{bucketNames(s.start, data.step).detail}</td>{(data.money ? [s.collected, s.spent, s.due, s.duePaid].map(money) : []).concat(String(s.active)).map((v, i) => <td key={i} className="py-1.5 pr-3 text-right">{v}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </Card>
      </details>
      <p className="text-xs text-[var(--color-text-secondary)]">Updated every half hour. Payments themselves show up in Billing at once.</p>
    </div>
  );
}

/** Money, renewals, attendance and enquiries over time, for the current branch. */
export function AnalyticsView() {
  const demo = isDemoMode();
  const mounted = useMounted();
  const { authenticated, apiFetch } = useSession();
  const [period, setPeriod] = useState<Analytics["period"]>("30d");
  const [loaded, setLoaded] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    apiFetch<Analytics>(`/api/v1/insights/analytics?period=${period}`)
      .then(({ data }) => { if (active) { setLoaded(data); setError(null); } })
      .catch((problem) => { if (active) setError(problem instanceof ApiProblemError ? problem.message : "Analytics could not be loaded."); });
    return () => { active = false; };
  }, [apiFetch, authenticated, demo, period]);

  const data = demo ? (mounted ? demoAnalytics(period) : null) : loaded;
  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Period"
        value={period}
        onChange={setPeriod}
        options={PERIODS.map(([key, label]) => ({ value: key, label }))}
      />
      <Notice tone="error">{error}</Notice>
      {!data && !error ? <SkeletonCards label="Loading analytics" cards={4} stats={6} /> : null}
      {data ? <div className={cn(data.period !== period && "opacity-60")}><Report data={data} /></div> : null}
    </div>
  );
}
