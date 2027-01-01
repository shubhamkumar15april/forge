import { formatMoneyMinor } from "@/lib/format";

/** Dates are always shown in the academy's time zone, wherever the phone is. */
const cache = new Map<string, Intl.DateTimeFormat>();
function format(zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${zone}|${JSON.stringify(options)}`;
  let formatter = cache.get(key);
  if (!formatter) cache.set(key, (formatter = new Intl.DateTimeFormat("en-IN", { timeZone: zone, ...options })));
  return formatter;
}

export const dayKey = (value: string | number | Date, zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
export const time = (value: string, zone: string) =>
  format(zone, { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(value)).replace(/\s?([ap])\.?m\.?/i, (_, p: string) => ` ${p.toLowerCase()}m`);
export const dayNumber = (value: string, zone: string) => format(zone, { day: "numeric" }).format(new Date(value));
export const monthShort = (value: string, zone: string) => format(zone, { month: "short" }).format(new Date(value));
export const fullDate = (value: string, zone: string) => format(zone, { weekday: "short", day: "numeric", month: "short" }).format(new Date(value));

export function dayName(value: string, zone: string, now = Date.now()): string {
  const day = dayKey(value, zone);
  if (day === dayKey(now, zone)) return "Today";
  if (day === dayKey(now + 86_400_000, zone)) return "Tomorrow";
  return format(zone, { weekday: "long", day: "numeric", month: "short" }).format(new Date(value));
}

/** A plain YYYY-MM-DD date, which has no time zone of its own. */
export const plainDate = (value: string) => format("UTC", { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00Z`));

export const shortDate = (value: string) => format("UTC", { day: "numeric", month: "short" }).format(new Date(`${value}T00:00:00Z`));
export const monthName = (month: string) => format("UTC", { month: "long", year: "numeric" }).format(new Date(`${month}-01T00:00:00Z`));

/** Whole amounts lose their ".00": ₹1,500, but ₹1,500.50. */
export const money = (minor: number, currency?: string) => formatMoneyMinor(minor, currency).replace(/\.00$/, "");

export function clock(startTime: string): string {
  const [h = 0, m = 0] = startTime.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** "Tue", for a plain YYYY-MM-DD date. */
export const weekdayShort = (value: string) => format("UTC", { weekday: "short" }).format(new Date(`${value}T00:00:00Z`));
/** "Wednesday, 23 December": today at the academy. */
export const longDate = (at: number, zone: string) => format(zone, { weekday: "long", day: "numeric", month: "long" }).format(new Date(at));
