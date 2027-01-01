/** Small helpers shared by the charts. Money is in the smallest unit (paise). */
const SYMBOL = (currency: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;

/** Short amounts for axes and tiles: ₹950, ₹12.5K, ₹1.2L, ₹3.4Cr. */
export function compactMoney(minor: number, currency: string): string {
  const major = Math.abs(minor) / 100;
  const steps: [number, string][] = currency === "INR" ? [[1e7, "Cr"], [1e5, "L"], [1e3, "K"]] : [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
  // 99,960 would round to 100K, so it reads 1L.
  const [size, unit] = steps.find(([limit]) => major >= limit * 0.9995) ?? [1, ""];
  const value = major / size;
  const text = value.toLocaleString("en-IN", { maximumFractionDigits: unit && value < 100 ? 1 : 0 });
  return `${minor < 0 ? "−" : ""}${SYMBOL(currency)}${text}${unit}`;
}

/** The axis: zero, a middle line and a round top at or above the highest value. */
export function axisTicks(highest: number): number[] {
  if (highest <= 0) return [0, 1];
  const size = 10 ** Math.floor(Math.log10(highest));
  const top = [1, 2, 4, 5, 8, 10].map((n) => n * size).find((n) => n >= highest)!;
  return [0, top / 2, top];
}

export type Change = { text: string; good: boolean | null };
/** How a number moved against the period before. `up` says whether more is good. */
export function changeSince(now: number | null | undefined, before: number | null | undefined, up: "good" | "bad"): Change | null {
  if (now == null || !before) return null;
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return { text: "Same as before", good: null };
  return { text: `${Math.abs(percent)}% ${percent > 0 ? "more" : "less"} than before`, good: percent > 0 === (up === "good") };
}
