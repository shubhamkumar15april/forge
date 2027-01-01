/** What the analytics page shows. Money is in the smallest unit (paise). */
export interface AnalyticsTotals {
  collected: number; online: number; refunded: number; due: number; duePaid: number; spent: number;
  newStudents: number; ended: number | null; renewed: number | null; leads: number; joined: number;
}
export interface Analytics {
  period: "30d" | "90d" | "12m";
  step: "day" | "week" | "month";
  fromDay: string;
  toDay: string;
  currency: string;
  /** False when the viewer may not see payments. */
  money: boolean;
  totals: AnalyticsTotals | null;
  /** The same number of days before this period. */
  before: AnalyticsTotals | null;
  activeStudents: number | null;
  activeBefore: number | null;
  series: { start: string; collected: number; spent: number; due: number; duePaid: number; active: number }[];
  byBatch: { name: string; amount: number }[];
  byStyle: { name: string; amount: number }[];
  /** Check-ins by weekday (1 Monday to 7 Sunday) and hour of the day. */
  hours: { weekday: number; hour: number; count: number }[];
  overdue: { amount: number; students: number } | null;
  /** Super admin with more than one branch only. */
  branches: { id: string; name: string; currency: string; collected: number; spent: number; active: number }[] | null;
}

/** "3 of 4" as a whole percentage, or null when there is nothing to divide by. */
export const share = (part: number | null | undefined, whole: number | null | undefined): number | null =>
  whole ? Math.round(((part ?? 0) / whole) * 100) : null;
