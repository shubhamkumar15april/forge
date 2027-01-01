import { useSyncExternalStore } from "react";
import { isPreview } from "./mode";

/** What the student ticked off in today's plan. Stays on this phone and starts empty every day. */
const KEY = "forge.student.ticks";
const listeners = new Set<() => void>();
let current: { day: string; done: string[] } | null = null;

function read(): { day: string; done: string[] } {
  if (current) return current;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as { day?: unknown; done?: unknown } | null;
    if (typeof raw?.day === "string" && Array.isArray(raw.done)) return (current = { day: raw.day, done: raw.done.map(String) });
  } catch { /* unreadable or a private window */ }
  return (current = { day: "", done: [] });
}

export function useTicks(today: string): { done: ReadonlySet<string>; toggle: (key: string) => void } {
  const state = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, read);
  const done = new Set(state.day === today ? state.done : []);
  return {
    done,
    toggle(key) {
      if (!done.delete(key)) done.add(key);
      current = { day: today, done: [...done] };
      if (!isPreview()) try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private window */ }
      for (const listener of listeners) listener();
    },
  };
}
