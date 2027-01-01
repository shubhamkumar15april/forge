"use client";

import React, { useState } from "react";
import { Check, Copy, CreditCard, RefreshCw } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

export interface PaymentProvider {
  provider: string; keyId: string | null; keySecretMask: string | null; secretMask: string | null;
  config: { studentPay?: boolean; autopay?: boolean }; enabled: boolean; lastVerifiedAt: string | null; lastError: string | null;
}

const EVENTS = [
  "payment_link.paid", "payment_link.cancelled", "payment_link.expired", "subscription.authenticated", "subscription.activated", "subscription.charged",
  "subscription.pending", "subscription.halted", "subscription.paused", "subscription.resumed", "subscription.cancelled", "subscription.completed",
];
const FIELD = "min-h-10 w-full rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 font-mono text-xs";

const newSecret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(27)))).replace(/[+/=]/g, "x");

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button type="button" size="sm" variant="secondary" aria-label={`Copy ${label}`} onClick={() => {
      void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
    }}>
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </Button>
  );
}

/** Super admin: connect this branch to its Razorpay account and choose what students can do with it. */
export function RazorpayPanel({ saved, onSaved }: { saved: PaymentProvider | null; onSaved: (item: PaymentProvider) => void }) {
  const demo = isDemoMode();
  const { user, branchId, apiFetch } = useSession();
  const canEdit = demo || user?.role === "owner";
  const [keyId, setKeyId] = useState(saved?.keyId ?? "");
  const [keySecret, setKeySecret] = useState("");
  const [secret, setSecret] = useState("");
  const [studentPay, setStudentPay] = useState(saved ? saved.config.studentPay === true : true);
  const [autopay, setAutopay] = useState(saved?.config.autopay === true);
  const [enabled, setEnabled] = useState(saved?.enabled ?? false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const webhookUrl = `${typeof window === "undefined" ? "" : window.location.origin}/api/v1/webhooks/payments/${branchId ?? "your-branch"}`;
  const isTest = (saved?.keyId ?? keyId).startsWith("rzp_test_");

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (!demo) {
        const { data } = await apiFetch<{ item: PaymentProvider }>("/api/v1/integrations/providers/payment", {
          method: "PUT",
          body: {
            provider: "razorpay", enabled, config: { studentPay, autopay },
            ...(keyId.trim() ? { keyId: keyId.trim() } : {}), ...(keySecret.trim() ? { keySecret: keySecret.trim() } : {}), ...(secret.trim() ? { secret: secret.trim() } : {}),
          },
        });
        onSaved(data.item);
      }
      setKeySecret("");
      setSecret("");
      setMessage({ text: demo ? "Example only: nothing is saved in demo mode." : keySecret.trim() ? "Saved. Razorpay accepted the keys." : "Saved.", bad: false });
    } catch (error) {
      setMessage({ text: error instanceof ApiProblemError ? error.message : "Could not save. Try again.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
            <div>
              <CardTitle>Online payments with Razorpay</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">Payment links, paying in the student app, and autopay. The money goes to your own Razorpay account.</p>
            </div>
          </div>
          <StatusBadge tone={!saved?.enabled ? "neutral" : isTest ? "warning" : "active"} label={!saved?.enabled ? "Off" : isTest ? "On, test keys" : "On"} />
        </div>
        {saved?.lastError ? <p className="text-xs text-[var(--color-warning-text)]">Last problem: {saved.lastError}</p> : null}

        <fieldset disabled={!canEdit} className="space-y-4">
          <legend className="sr-only">Razorpay settings</legend>
          <section className="space-y-2">
            <h3 className="text-xs font-semibold">1. API keys</h3>
            <p className="text-xs text-[var(--color-text-secondary)]">In Razorpay, open Account &amp; Settings, then API Keys, and make a key. Try test keys first: no real money moves.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="rzp-key" className="mb-1 block text-xs font-medium">Key ID</label>
                <input id="rzp-key" value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="rzp_test_…" autoComplete="off" spellCheck={false} className={FIELD} />
              </div>
              <div>
                <label htmlFor="rzp-secret" className="mb-1 block text-xs font-medium">Key secret</label>
                <input id="rzp-secret" type="password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} placeholder={saved?.keySecretMask ? `Saved: ${saved.keySecretMask}` : "Paste the key secret"} autoComplete="new-password" className={FIELD} />
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold">2. Webhook</h3>
            <p className="text-xs text-[var(--color-text-secondary)]">This is how Razorpay tells Forge that a payment arrived. In Razorpay, open Account &amp; Settings, then Webhooks, and add one with this address and secret.</p>
            <div className="flex flex-wrap items-center gap-2">
              <input readOnly aria-label="Webhook address" value={webhookUrl} onFocus={(e) => e.target.select()} className={`${FIELD} flex-1 basis-60 bg-[var(--color-bg-subtle)]`} />
              <CopyButton value={webhookUrl} label="webhook address" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Webhook secret" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={saved?.secretMask ? `Saved: ${saved.secretMask}` : "Webhook secret, 24 letters or more"} autoComplete="off" spellCheck={false} className={`${FIELD} flex-1 basis-60`} />
              {secret ? <CopyButton value={secret} label="webhook secret" /> : null}
              <Button type="button" size="sm" variant="secondary" onClick={() => setSecret(newSecret())}><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /><span>Make a secret</span></Button>
            </div>
            {secret ? <p className="text-xs text-[var(--color-text-secondary)]">Copy it into Razorpay now. After you save, Forge never shows it again.</p> : null}
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-[var(--color-accent-text)]">Events to tick in Razorpay ({EVENTS.length})</summary>
              <ul className="mt-2 grid gap-x-4 gap-y-1 font-mono sm:grid-cols-2">{EVENTS.map((name) => <li key={name}>{name}</li>)}</ul>
            </details>
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold">3. Switch it on</h3>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /><span>Accept online payments in this branch</span></label>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={studentPay} disabled={!enabled} onChange={(e) => setStudentPay(e.target.checked)} /><span>Students can pay their fees in the student app</span></label>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={autopay} disabled={!enabled} onChange={(e) => setAutopay(e.target.checked)} /><span>Students can turn on autopay. Ask Razorpay to enable Subscriptions with UPI Autopay on your account first.</span></label>
          </section>
          {canEdit ? <Button type="submit" size="sm" loading={busy}>Save online payments</Button> : <p className="text-xs text-[var(--color-text-secondary)]">Only a Super admin can change this.</p>}
        </fieldset>
        {message ? <p role={message.bad ? "alert" : "status"} className={message.bad ? "text-xs text-[var(--color-danger-text)]" : "text-xs text-[var(--color-success-text)]"}>{message.text}</p> : null}
      </form>
    </Card>
  );
}
