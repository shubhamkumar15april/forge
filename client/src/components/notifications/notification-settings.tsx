"use client";

import React, { useEffect, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { demoNotificationSettings } from "@/demo/notifications";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import type { NotificationSettings as Settings } from "@/lib/notifications";

const SWITCHES = [
  ["staffPayments", "Tell admins about every payment and refund"],
  ["studentPayments", "Tell the student when their payment is recorded"],
  ["dailySummary", "Send the nightly summary"],
] as const;

/** Super admin: what is sent for this branch, and when. */
export function NotificationSettings() {
  const demo = isDemoMode();
  const { apiFetch, authenticated, branchName } = useSession();
  const [form, setForm] = useState<Settings | null>(demo ? demoNotificationSettings : null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    apiFetch<Settings>("/api/v1/notifications/settings").then(({ data }) => { if (active) setForm(data); }).catch(() => {});
    return () => { active = false; };
  }, [apiFetch, authenticated, demo]);

  if (!form) return null;
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (!demo) {
        const { version, ...body } = form;
        setForm((await apiFetch<Settings>("/api/v1/notifications/settings", { method: "PUT", body, ifMatch: version })).data);
      }
      setMessage({ text: "Saved.", bad: false });
    } catch (error) {
      setMessage({ text: error instanceof ApiProblemError ? error.message : "Could not save. Try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <form onSubmit={(event) => void save(event)} className="space-y-3">
        <CardTitle>What is sent{branchName ? ` for ${branchName}` : ""}</CardTitle>
        {SWITCHES.map(([key, label]) => (
          <label key={key} className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.checked })} />
            <span>{label}</span>
          </label>
        ))}
        <label className="flex items-center gap-2 text-xs">
          <span>Summary time</span>
          <input type="time" required value={form.dailySummaryTime} disabled={!form.dailySummary} onChange={(event) => setForm({ ...form, dailySummaryTime: event.target.value.slice(0, 5) })}
            className="min-h-9 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-xs disabled:opacity-60" />
        </label>
        <Button type="submit" size="sm" loading={busy}>Save</Button>
        {message ? <p role={message.bad ? "alert" : "status"} className={message.bad ? "text-xs text-[var(--color-danger-text)]" : "text-xs text-[var(--color-success-text)]"}>{message.text}</p> : null}
      </form>
    </Card>
  );
}
