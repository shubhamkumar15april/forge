"use client";

import { useEffect, useRef, useState } from "react";
import { createMeeting, type MeetingEngine, type MeetingOptions, type MeetingState } from "@/lib/meetings/engine";

export interface Reaction { id: number; from: string; emoji: string }

/** Opens one visit to a class. `visit` changes when the person joins again. */
export function useMeeting(visit: number, options: Pick<MeetingOptions, "ticket" | "url">) {
  const [held, setHeld] = useState<{ engine: MeetingEngine; state: MeetingState } | null>(null);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const latest = useRef(options);
  useEffect(() => { latest.current = options; });
  useEffect(() => {
    let live = true;
    let count = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let engine: MeetingEngine | null = null;
    const show = (state: MeetingState) => { if (live && engine) setHeld({ engine, state }); };
    engine = createMeeting({
      url: latest.current.url, ticket: () => latest.current.ticket(), onChange: show,
      onReaction(from, emoji) {
        const id = ++count;
        setReactions((all) => [...all.slice(-19), { id, from, emoji }]);
        const timer = setTimeout(() => { timers.delete(timer); setReactions((all) => all.filter((r) => r.id !== id)); }, 4_000);
        timers.add(timer);
      },
    });
    show(engine.state);
    const opened = engine;
    return () => { live = false; timers.forEach(clearTimeout); opened.dispose(); };
  }, [visit]);
  return { held, reactions };
}

/** The clock, once a second while something shows it. */
export function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const watcher = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Keeps the screen on, as a class can go on for an hour without a touch. */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const hold = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then((next) => { if (done) void next.release(); else lock = next; }, () => undefined);
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => { done = true; document.removeEventListener("visibilitychange", hold); void lock?.release().catch(() => undefined); };
  }, [on]);
}
