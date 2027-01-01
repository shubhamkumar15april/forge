"use client";

import React, { useEffect, useState } from "react";
import { Repeat } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ShareLink } from "@/components/billing/share-link";
import { demoAutopay } from "@/demo/online-payments";
import { can } from "@/lib/access/permissions";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { AUTOPAY_STATUS, LIVE_AUTOPAY, shortDate, type Autopay } from "@/lib/online-payments";

/** On a student: collect every fee by itself, once the student has approved it in Razorpay. */
export function AutopayCard({ member }: { member: { id: string; name: string; phone?: string | null } }) {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const canChange = demo || can(user, "billing.collect");
  const [item, setItem] = useState<Autopay | null>(null);
  const [ready, setReady] = useState(demo);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    apiFetch<{ items: Autopay[] }>(`/api/v1/autopay?memberId=${encodeURIComponent(member.id)}&limit=1`)
      .then(({ data }) => { if (active) { setItem(data.items[0] ?? null); setReady(true); } })
      .catch(() => {});
    return () => { active = false; };
  }, [apiFetch, authenticated, demo, member.id]);

  const run = async (name: string, path: string, body?: object) => {
    setBusy(name);
    setProblem(null);
    try {
      if (demo) {
        setItem(name === "start" ? { ...demoAutopay[0]!, memberId: member.id, status: "created", url: "https://rzp.io/rzp/example", paidCount: 0 } : (old) => old && { ...old, status: name === "cancel" ? "cancelled" : old.status, url: null });
        return;
      }
      setItem((await apiFetch<Autopay>(path, { method: "POST", body: body ?? {} })).data);
    } catch (error) {
      setProblem(error instanceof ApiProblemError ? error.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (!ready) return null;
  const live = item && LIVE_AUTOPAY.includes(item.status) ? item : null;
  const shown = item ? AUTOPAY_STATUS[item.status] : null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Repeat className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
          <CardTitle>Autopay</CardTitle>
        </div>
        {shown ? <StatusBadge tone={shown.tone} label={shown.label} /> : null}
      </div>
      {live ? (
        <>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {formatMoneyMinor(live.amountMinor, live.currency)} for {live.planName}.
            {live.nextChargeAt ? ` Next charge ${shortDate(live.nextChargeAt)}.` : ""}
            {live.paidCount ? ` ${live.paidCount} ${live.paidCount === 1 ? "payment" : "payments"} so far.` : ""}
          </p>
          {live.lastError ? <p className="text-xs text-[var(--color-warning-text)]">{live.lastError}. The last payment was kept as credit.</p> : null}
          {live.url ? <ShareLink url={live.url} label="Autopay approval link" phone={member.phone} message={`Please approve autopay of ${formatMoneyMinor(live.amountMinor, live.currency)} for ${live.planName}:`} /> : null}
          {canChange ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" loading={busy === "check"} disabled={Boolean(busy)} onClick={() => void run("check", `/api/v1/autopay/${live.id}/check`)}>Check with Razorpay</Button>
              <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Turn off</Button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose min-w-0 flex-1 basis-60 text-xs text-[var(--color-text-secondary)]">
            The student approves once. After that every fee is collected on time and the enrolment is renewed by itself.
          </p>
          {canChange ? <Button type="button" size="sm" loading={busy === "start"} disabled={Boolean(busy)} onClick={() => void run("start", "/api/v1/autopay", { memberId: member.id })}>Set up autopay</Button> : null}
        </div>
      )}
      {problem ? <p role="alert" className="text-xs text-[var(--color-danger-text)]">{problem}</p> : null}
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={`Turn off autopay for ${member.name}?`} description="Razorpay stops charging the student straight away."
        consequence="The next fee must be collected another way. To use autopay again the student has to approve it again." confirmLabel="Turn off autopay"
        onConfirm={async () => { setConfirming(false); if (live) await run("cancel", `/api/v1/autopay/${live.id}/cancel`); }} />
    </Card>
  );
}
