import { formatMoneyMinor } from "@/lib/format";
import { formatWeekdays, type BatchSummary } from "@/lib/dance/dance-api";

export interface TrainerOption { id: string; name: string; status?: string }
export interface FeeOption { id: string; name: string; versionId: string; priceMinor: number; days: number; currency: string }

export const inputClass = "field w-full";
export const labelClass = "mb-1 block text-xs font-semibold";
export const mutedClass = "text-xs text-[var(--color-text-secondary)]";

export const FEE_PERIODS = [
  { days: 30, label: "Every month" },
  { days: 90, label: "Every 3 months" },
  { days: 180, label: "Every 6 months" },
  { days: 365, label: "Every year" },
] as const;

export function errorText(error: unknown, fallback = "Something went wrong.") {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** "17:00" formatted as "5:00 pm" */
export function clock(time: string): string {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export const minutesOf = (time: string) => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
};

export function endTime(start: string, minutes: number): string {
  const end = (minutesOf(start) + minutes) % 1440;
  return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
}

export function schedule(batch: Pick<BatchSummary, "weekdays" | "startTime" | "durationMinutes">): string {
  return `${formatWeekdays(batch.weekdays)} · ${clock(batch.startTime)} to ${clock(endTime(batch.startTime, batch.durationMinutes))}`;
}

export function feeText(priceMinor: number, days: number, currency: string): string {
  const period = days === 30 ? "a month" : days === 90 ? "every 3 months" : days === 180 ? "every 6 months" : days === 365 ? "a year" : `for ${days} days`;
  return `${formatMoneyMinor(priceMinor, currency)} ${period}`;
}

/** A calendar date such as 2026-12-29, shown as 29 Dec 2026. */
export const dayText = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
