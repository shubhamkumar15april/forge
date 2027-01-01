import type { AppSlot } from "./config";

/** Dates in the branch's time zone, and the bookable times of a slot. Shared by the staff page, the student app and tests. */
function wallTime(date: Date, zone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** An instant as the value of a datetime-local field, in the branch's time zone. */
export const toField = (iso: string | null, zone: string) => (iso ? wallTime(new Date(iso), zone) : "");

export function fromField(value: string, zone: string): string {
  const wanted = Date.parse(`${value}:00Z`);
  let guess = wanted;
  // Two passes settle the offset, also around a clock change.
  for (let i = 0; i < 2; i += 1) guess += wanted - Date.parse(`${wallTime(new Date(guess), zone)}:00Z`);
  return new Date(guess).toISOString();
}

export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
/** Monday is 1 and Sunday is 7. */
export const isoWeekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The days a student can choose from today on, whether or not a place is free. */
export function slotDays(slot: AppSlot, today: string): string[] {
  return Array.from({ length: slot.daysAhead + 1 }, (_, i) => addDays(today, i))
    .filter((day) => slot.weekdays.includes(isoWeekday(day)) && !slot.closedDays.includes(day));
}

/** Every start time on one day. The server checks the same rule before it books. */
export function slotTimes(slot: AppSlot, day: string, zone: string): string[] {
  const times: string[] = [];
  for (let at = minutes(slot.startTime); at + slot.slotMinutes <= minutes(slot.endTime); at += slot.slotMinutes) {
    times.push(fromField(`${day}T${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`, zone));
  }
  return times;
}
