"use client";

import React, { useEffect, useMemo, useState } from "react";
import { BellRing } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { pushApi, pushState, turnPushOff, turnPushOn, type PushState } from "@/lib/push-client";

const HELP: Record<PushState, string> = {
  on: "This device shows an alert for every payment and for the nightly summary, even when Forge is closed.",
  off: "Get an alert on this phone or computer for every payment and for the nightly summary, even when Forge is closed.",
  blocked: "Alerts are blocked for this site in your browser. Open the site settings next to the address, allow notifications, then reload.",
  unsupported: "This browser cannot show alerts here. On an iPhone, add Forge to the Home Screen first and open it from there.",
};

export function DeviceAlerts() {
  const demo = isDemoMode();
  const { apiFetch } = useSession();
  const api = useMemo(() => pushApi(apiFetch), [apiFetch]);
  const [state, setState] = useState<PushState | null>(demo ? "off" : null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    let active = true;
    pushState("/").then((next) => { if (active) setState(next); }).catch(() => { if (active) setState("unsupported"); });
    return () => { active = false; };
  }, [demo]);

  const change = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (demo) setState(state === "on" ? "off" : "on");
      else setState(state === "on" ? await turnPushOff("/", api) : await turnPushOn("/", api));
    } catch (error) {
      setProblem(error instanceof ApiProblemError ? error.message : "Alerts could not be changed on this device. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2"><BellRing className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" /><CardTitle>Alerts on this device</CardTitle></div>
        {state === "on" ? <StatusBadge tone="active" label="On" /> : null}
      </div>
      <p className="text-xs text-[var(--color-text-secondary)]">{HELP[state]}</p>
      {state === "on" || state === "off" ? (
        <Button type="button" size="sm" variant={state === "on" ? "secondary" : "primary"} loading={busy} onClick={() => void change()}>{state === "on" ? "Turn off on this device" : "Turn on alerts"}</Button>
      ) : null}
      {problem ? <p role="alert" className="text-xs text-[var(--color-danger-text)]">{problem}</p> : null}
    </Card>
  );
}
