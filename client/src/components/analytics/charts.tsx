"use client";

import React, { useState } from "react";
import { TableRegion } from "@/components/ui/table-region";
import { axisTicks } from "@/lib/chart-scale";
import { cn } from "@/lib/utils";

export interface Series { name: string; color: string }
export interface Point { label: string; detail: string; values: number[] }

const HEIGHT = "h-48";

function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-secondary)]">
      {series.map((s) => <li key={s.name} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />{s.name}</li>)}
    </ul>
  );
}

function Tooltip({ point, series, format, at }: { point: Point; series: Series[]; format: (n: number) => string; at: number }) {
  return (
    <div className="pointer-events-none absolute top-0 z-10 w-max max-w-48 -translate-x-1/2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs shadow-lg" style={{ left: `clamp(4.5rem, ${at}%, calc(100% - 4.5rem))` }}>
      <p className="text-xs text-[var(--color-text-secondary)]">{point.detail}</p>
      {series.map((s, i) => (
        <p key={s.name} className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-0.5 w-3 rounded" style={{ background: s.color }} />{s.name}</span>
          <span className="font-semibold tabular-nums">{format(point.values[i] ?? 0)}</span>
        </p>
      ))}
    </div>
  );
}

/** The frame every time chart shares: grid lines, value axis, day labels and the hover box. */
function Plot({ points, series, format, axis, top, label, children }: {
  points: Point[]; series: Series[]; format: (n: number) => string; axis: (n: number) => string; top: number[]; label: string;
  children: (hovered: number | null) => React.ReactNode;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const highest = top.at(-1)!;
  const every = Math.ceil(points.length / 5);
  const find = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHovered(Math.min(points.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * points.length))));
  };
  return (
    <div className="space-y-2">
      {series.length > 1 ? <Legend series={series} /> : null}
      <div className="flex gap-2">
        <div aria-hidden="true" className={cn(HEIGHT, "relative w-11 shrink-0 text-right text-xs tabular-nums text-[var(--color-text-secondary)]")}>
          {top.map((tick) => <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - (tick / highest) * 100}%` }}>{axis(tick)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div role="img" aria-label={label} className={cn(HEIGHT, "relative touch-pan-y")} onPointerMove={find} onPointerDown={find} onPointerLeave={() => setHovered(null)}>
            {top.map((tick) => <span key={tick} className={cn("absolute inset-x-0 border-t", tick ? "border-[var(--color-border)]" : "border-[var(--color-border-strong)]")} style={{ top: `${100 - (tick / highest) * 100}%` }} />)}
            {children(hovered)}
            {hovered !== null && points[hovered] ? <Tooltip point={points[hovered]} series={series} format={format} at={((hovered + 0.5) / points.length) * 100} /> : null}
          </div>
          <div aria-hidden="true" className="mt-1.5 flex text-xs text-[var(--color-text-secondary)]">
            {points.map((p, i) => <span key={p.detail} className="relative h-4 flex-1">{i % every === 0 ? <span className={cn("absolute whitespace-nowrap", i === 0 ? "left-0" : "left-1/2 -translate-x-1/2")}>{p.label}</span> : null}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

interface TimeChart { points: Point[]; series: Series[]; format: (n: number) => string; axis: (n: number) => string; label: string }

/** Columns side by side, or stacked when the values are parts of one whole. */
export function ColumnChart({ stacked, ...chart }: TimeChart & { stacked?: boolean }) {
  const top = axisTicks(Math.max(...chart.points.map((p) => stacked ? p.values.reduce((a, b) => a + b, 0) : Math.max(...p.values)), 0));
  const highest = top.at(-1)!;
  return (
    <Plot {...chart} top={top}>
      {(hovered) => (
        <div className="absolute inset-0 flex">
          {chart.points.map((p, i) => (
            <div key={p.detail} className={cn("flex min-w-0 flex-1 px-px", stacked ? "flex-col-reverse items-center" : "items-end justify-center gap-0.5", hovered === i && "bg-[var(--color-bg-subtle)]")}>
              {p.values.map((value, s) => value > 0 ? (
                <span key={chart.series[s]!.name} className={cn("block w-full max-w-6", (!stacked || p.values.slice(s + 1).every((v) => !v)) && "rounded-t", stacked && s > 0 && "border-b-2 border-[var(--color-bg-surface)]")}
                  style={{ height: `max(2px, ${(value / highest) * 100}%)`, background: chart.series[s]!.color }} />
              ) : stacked ? null : <span key={chart.series[s]!.name} className="block w-full max-w-6" />)}
            </div>
          ))}
        </div>
      )}
    </Plot>
  );
}

/** One line over time. Its axis starts at zero, so small changes never look like big ones. */
export function LineChart(chart: TimeChart) {
  const top = axisTicks(Math.max(...chart.points.map((p) => p.values[0] ?? 0), 0));
  const highest = top.at(-1)!;
  const x = (i: number) => ((i + 0.5) / chart.points.length) * 100;
  const y = (i: number) => 100 - ((chart.points[i]!.values[0] ?? 0) / highest) * 100;
  const color = chart.series[0]!.color;
  return (
    <Plot {...chart} top={top}>
      {(hovered) => {
        const dot = hovered ?? chart.points.length - 1;
        return (
          <>
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
              <polyline points={chart.points.map((_, i) => `${x(i)},${y(i)}`).join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {hovered !== null ? <span className="absolute inset-y-0 border-l border-[var(--color-border-strong)]" style={{ left: `${x(hovered)}%` }} /> : null}
            {chart.points[dot] ? <span className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--color-bg-surface)]" style={{ left: `${x(dot)}%`, top: `${y(dot)}%`, background: color }} /> : null}
          </>
        );
      }}
    </Plot>
  );
}

/** Ranked amounts, each with its value written beside it. */
export function RankedBars({ rows, format, label }: { rows: { name: string; amount: number }[]; format: (n: number) => string; label: string }) {
  const highest = Math.max(...rows.map((r) => r.amount), 1);
  return (
    <ul aria-label={label} className="space-y-2.5 text-xs">
      {rows.map((row) => (
        <li key={row.name} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-3"><span className="min-w-0 truncate" title={row.name}>{row.name}</span><span className="font-semibold tabular-nums">{format(row.amount)}</span></div>
          <div className="h-2.5"><div className="h-full rounded-r bg-[var(--color-chart-1)] group-hover:opacity-80" style={{ width: `max(2px, ${(row.amount / highest) * 100}%)` }} /></div>
        </li>
      ))}
    </ul>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hourName = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}`;

/** Check-ins by weekday and hour: the darker the square, the busier the hour. */
export function HeatMap({ hours }: { hours: { weekday: number; hour: number; count: number }[] }) {
  const [hovered, setHovered] = useState<{ weekday: number; hour: number; count: number } | null>(null);
  const counts = new Map(hours.map((h) => [`${h.weekday}-${h.hour}`, h.count]));
  const first = Math.min(...hours.map((h) => h.hour));
  const columns = Array.from({ length: Math.max(...hours.map((h) => h.hour)) - first + 1 }, (_, i) => first + i);
  const highest = Math.max(...hours.map((h) => h.count));
  const busiest = hours.reduce((best, h) => (h.count > best.count ? h : best));
  const shown = hovered ?? busiest;
  return (
    <div className="space-y-2">
      <TableRegion label="Check-ins heatmap by weekday and hour" className="relative">
        <table className="w-full min-w-[24rem] table-fixed border-separate border-spacing-0.5 text-xs" onPointerLeave={() => setHovered(null)}>
          <caption className="sr-only">Check-ins by weekday and hour</caption>
          <thead><tr><td className="w-9" />{columns.map((hour, i) => <th key={hour} scope="col" className="overflow-visible whitespace-nowrap font-normal text-[var(--color-text-secondary)]">{i % (columns.length > 9 ? 2 : 1) === 0 ? hourName(hour) : <span className="sr-only">{hourName(hour)}</span>}</th>)}</tr></thead>
          <tbody>
            {DAYS.map((name, day) => (
              <tr key={name}>
                <th scope="row" className="text-left font-normal text-[var(--color-text-secondary)]">{name}</th>
                {columns.map((hour) => {
                  const count = counts.get(`${day + 1}-${hour}`) ?? 0;
                  return (
                    <td key={hour} onPointerEnter={() => setHovered({ weekday: day + 1, hour, count })} onPointerDown={() => setHovered({ weekday: day + 1, hour, count })}
                      className={cn("h-6 rounded", shown.weekday === day + 1 && shown.hour === hour && "ring-2 ring-[var(--color-text-primary)]")}
                      style={{ background: count ? `color-mix(in oklab, var(--color-chart-1) ${Math.round(18 + (count / highest) * 82)}%, var(--color-bg-surface))` : "var(--color-bg-subtle)" }}>
                      <span className="sr-only">{count}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
      <p className="text-xs text-[var(--color-text-secondary)]">{hovered ? "" : "Busiest: "}<b className="text-[var(--color-text-primary)]">{DAYS[shown.weekday - 1]}, {hourName(shown.hour)}</b>, {shown.count} {shown.count === 1 ? "check-in" : "check-ins"}</p>
    </div>
  );
}
