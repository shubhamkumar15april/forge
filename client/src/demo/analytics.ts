import type { Analytics, AnalyticsTotals } from "@/lib/analytics";

const DAY = 86_400_000;
/** The same made-up number every time for the same day, so the example page never jumps. */
const noise = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };

/** Example analytics for demo mode. */
export function demoAnalytics(period: Analytics["period"], now = Date.now()): Analytics {
  const { days, step, count } = { "30d": { days: 30, step: "day" as const, count: 30 }, "90d": { days: 91, step: "week" as const, count: 13 }, "12m": { days: 365, step: "month" as const, count: 12 } }[period];
  const iso = (offset: number) => new Date(now - offset * DAY).toISOString().slice(0, 10);
  const perStep = days / count;
  const series = Array.from({ length: count }, (_, i) => {
    const seed = i + days;
    const due = Math.round((perStep * 560_000 * (0.6 + noise(seed)) * (0.8 + (0.4 * i) / count)) / 50_000) * 50_000;
    const last = i === count - 1;
    const duePaid = Math.round((due * (last ? 0.55 : 0.82 + noise(seed + 9) * 0.16)) / 50_000) * 50_000;
    return { start: iso(Math.round((count - 1 - i) * perStep)), due, duePaid, collected: Math.round((duePaid * (0.85 + noise(seed + 5) * 0.3)) / 50_000) * 50_000,
      spent: Math.round(perStep * 190_000 * (noise(seed + 3) > 0.45 || step !== "day" ? noise(seed + 4) + 0.5 : 0)), active: Math.round(168 + (i / count) * 24 + noise(seed + 7) * 3) };
  });
  const sum = (key: "collected" | "spent" | "due" | "duePaid") => series.reduce((total, s) => total + s[key], 0);
  const collected = sum("collected");
  const totals: AnalyticsTotals = {
    collected, online: Math.round(collected * 0.46), refunded: 150_000, due: sum("due"), duePaid: sum("duePaid"), spent: sum("spent"),
    newStudents: Math.round(days * 0.4), ended: Math.round(days * 0.9), renewed: Math.round(days * 0.76), leads: Math.round(days * 0.8), joined: Math.round(days * 0.29),
  };
  const split = (shares: [string, number][]) => shares.map(([name, part]) => ({ name, amount: Math.round(collected * part) }));
  return {
    period, step, fromDay: iso(days - 1), toDay: iso(0), currency: "INR", money: true, totals,
    before: { ...totals, collected: Math.round(collected * 0.89), spent: Math.round(totals.spent * 1.06), renewed: Math.round(days * 0.7), joined: Math.round(days * 0.25), newStudents: Math.round(days * 0.34) },
    activeStudents: series.at(-1)!.active, activeBefore: 168, series,
    byBatch: split([["Kathak Juniors", 0.27], ["Hip-hop Teens", 0.22], ["Bharatanatyam Evening", 0.18], ["Contemporary Adults", 0.14], ["Bollywood Weekend", 0.12], ["No batch", 0.07]]),
    byStyle: split([["Kathak", 0.31], ["Hip-hop", 0.22], ["Bharatanatyam", 0.18], ["Contemporary", 0.14], ["Bollywood", 0.12], ["No batch", 0.03]]),
    hours: [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [7, 8, 9, 10, 11, 16, 17, 18, 19, 20].map((hour) => ({
      weekday, hour, count: weekday === 7 && hour > 12 ? 0 : Math.round((hour >= 17 && hour <= 19 ? 26 : weekday >= 6 && hour < 12 ? 20 : 6) * (days / 30) * (0.5 + noise(weekday * 31 + hour))),
    }))).filter((h) => h.count),
    overdue: { amount: 1_750_000, students: 6 },
    branches: [
      { id: "b1", name: "Forge Main Studio", currency: "INR", collected, spent: totals.spent, active: series.at(-1)!.active },
      { id: "b2", name: "Lakeside Studio", currency: "INR", collected: Math.round(collected * 0.58), spent: Math.round(totals.spent * 0.7), active: 104 },
    ],
  };
}
