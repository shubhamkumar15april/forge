/**
 * Today's date (YYYY-MM-DD) in the active branch's time zone, worked out in the
 * browser from the session. Same rule as the server's `gymDay`, so screens no
 * longer call the full dashboard endpoint just to learn the date.
 */
export function branchDay(timeZone: string | null | undefined, now = new Date()): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(now);
      const get = (name: string) => parts.find((part) => part.type === name)?.value;
      return `${get("year")}-${get("month")}-${get("day")}`;
    } catch {
      // Unknown zone: fall through to the device date.
    }
  }
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
