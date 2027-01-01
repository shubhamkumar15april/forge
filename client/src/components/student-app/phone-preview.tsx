"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { AppBrand, AppContent, ThemeChoice } from "@/lib/student-app/config";

function show(target: Window, screen: string) {
  target.location.hash = `#/${screen}`;
}

/**
 * A browser that once opened /app/ keeps that copy until the student taps
 * Update. The preview would then show an old design after every release, so
 * bring that copy up to date before the frame loads.
 */
async function freshenApp(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration("/app/");
  if (!registration || new URL(registration.scope).pathname !== "/app/") return;
  await registration.update();
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return;
  await new Promise<void>((resolve) => {
    const step = () => {
      if (worker.state === "installed") worker.postMessage({ type: "SKIP_WAITING" });
      if (worker.state === "activated" || worker.state === "redundant") resolve();
    };
    worker.addEventListener("statechange", step);
    step();
  });
}
const builtLabel = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** The real student app in a frame, drawing the unsaved design with a made-up student. */
export function PhonePreview({ brand, content, screen, theme }: { brand: AppBrand; content: AppContent; screen: string; theme: ThemeChoice | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ brand, content, theme });
  const ready = useRef(false);
  const [fresh, setFresh] = useState(false);
  const [builtAt, setBuiltAt] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // Offline or a slow connection: show the copy there is.
    const slow = new Promise<void>((resolve) => setTimeout(resolve, 6_000));
    void Promise.race([freshenApp().catch(() => undefined), slow]).then(() => { if (active) setFresh(true); });
    return () => { active = false; };
  }, []);

  const send = useCallback(() => {
    if (ready.current) frame.current?.contentWindow?.postMessage({ type: "forge-preview", ...latest.current }, window.location.origin);
  }, []);

  useEffect(() => {
    latest.current = { brand, content, theme };
    const timer = setTimeout(send, 150);
    return () => clearTimeout(timer);
  }, [brand, content, theme, send]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: string; builtAt?: string } | null;
      if (data?.type !== "forge-preview-ready") return;
      ready.current = true;
      setBuiltAt(data.builtAt ?? null);
      send();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [send]);

  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (ready.current && target) show(target, screen);
  }, [screen]);

  return (
    <>
      <div className="mx-auto w-full max-w-[360px] rounded-[36px] border-8 border-[#16161C] bg-[#16161C] shadow-xl">
        <iframe ref={frame} title="Student app preview" src={fresh ? "/app/?preview=1" : undefined} className="block h-[640px] w-full rounded-[28px] bg-[var(--color-bg-canvas)]" />
      </div>
      {builtAt ? <p className="mt-2 text-center text-xs text-[var(--color-text-secondary)]">App version: {builtLabel(builtAt)}</p> : null}
    </>
  );
}
