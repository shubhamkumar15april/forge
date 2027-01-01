"use client";

import React, { useEffect, useState } from "react";
import { MailCheck, Send } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { RazorpayPanel, type PaymentProvider } from "@/components/settings/razorpay-panel";

interface ProviderItem extends PaymentProvider {
  category: "payment" | "messaging" | "accounting";
  endpointUrl: string | null;
}

interface ReminderJobView {
  id: string;
  memberName: string;
  memberCode: string;
  channel: string;
  templateKey: string;
  recipient: string;
  status: string;
  attemptCount: number;
  providerDeliveryId: string | null;
  lastError: string | null;
}

interface WebhookEventView {
  id: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  amountMinor: number | null;
  currency: string | null;
  reconciliationStatus: string;
  receivedAt: string;
}

export function M5ProvidersPanel({ onChanged }: { onChanged?: () => void }) {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const isOwner = user?.role === "owner";

  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [reminders, setReminders] = useState<ReminderJobView[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEventView[]>([]);
  const [loading, setLoading] = useState(!demo);

  // Forms

  const [msgProvider, setMsgProvider] = useState("webhook");
  const [msgUrl, setMsgUrl] = useState("");
  const [msgSecret, setMsgSecret] = useState("");
  const [msgEnabled, setMsgEnabled] = useState(false);

  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void Promise.all([
      apiFetch<{ items: ProviderItem[] }>("/api/v1/integrations/providers"),
      apiFetch<{ items: ReminderJobView[] }>("/api/v1/integrations/reminders?limit=15").catch(() => ({
        data: { items: [] as ReminderJobView[] },
      })),
      apiFetch<{ items: WebhookEventView[] }>("/api/v1/integrations/payments/webhooks?limit=15").catch(() => ({
        data: { items: [] as WebhookEventView[] },
      })),
    ])
      .then(([{ data: p }, { data: r }, { data: w }]) => {
        if (!active) return;
        setProviders(p.items);
        setReminders(r.items);
        setWebhooks(w.items);

        const msg = p.items.find((x) => x.category === "messaging");
        if (msg) {
          setMsgProvider(msg.provider);
          setMsgUrl(msg.endpointUrl ?? "");
          setMsgEnabled(msg.enabled);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load external providers.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  if (demo) {
    return (
      <div className="space-y-4">
      <RazorpayPanel saved={null} onSaved={() => {}} />
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Messaging &amp; Reminder Queue</CardTitle>
          <StatusBadge tone="neutral" label="Server Mode only" />
        </div>
        <p className="text-xs text-[var(--color-text-secondary)]">
          SMS, WhatsApp, and email dispatch queues and delivery logs are configured and
          audited live in Server Mode.
        </p>
      </Card>
      </div>
    );
  }

  const saveProvider = async (
    category: "messaging",
    body: { provider: string; endpointUrl?: string; secret?: string; enabled: boolean },
  ) => {
    setError(null);
    setFeedback(null);
    setBusyCategory(category);
    try {
      const { data } = await apiFetch<{ item: ProviderItem }>(`/api/v1/integrations/providers/${category}`, {
        method: "PUT",
        body,
      });
      setProviders((prev) => [data.item, ...prev.filter((p) => p.category !== category)]);
      setMsgSecret("");
      setFeedback(`Saved ${category} connector (${data.item.enabled ? "Connected" : "Disabled"}).`);
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : `Failed to update ${category} connector.`);
    } finally {
      setBusyCategory(null);
    }
  };

  const handleDispatchReminders = async () => {
    setError(null);
    setFeedback(null);
    setDispatching(true);
    try {
      const { data } = await apiFetch<{ processed: number; sent: number; retried: number; failed: number }>(
        "/api/v1/integrations/reminders/dispatch",
        { method: "POST" },
      );
      setFeedback(`Dispatched ${data.processed} due reminder(s): ${data.sent} sent, ${data.retried} scheduled retry.`);
      const { data: refreshed } = await apiFetch<{ items: ReminderJobView[] }>("/api/v1/integrations/reminders?limit=15");
      setReminders(refreshed.items);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to dispatch reminder queue.");
    } finally {
      setDispatching(false);
    }
  };

  const payItem = providers.find((x) => x.category === "payment");
  const msgItem = providers.find((x) => x.category === "messaging");

  return (
    <div className="space-y-4">
      <Notice tone="error">{error}</Notice>
      <Notice tone="success">{feedback}</Notice>

      {loading ? (
        <Card>
          <SkeletonLines label="Loading providers" lines={3} />
        </Card>
      ) : (
        <>
          <RazorpayPanel saved={payItem?.provider === "razorpay" ? payItem : null}
            onSaved={(item) => { setProviders((prev) => [{ ...item, category: "payment", endpointUrl: null }, ...prev.filter((p) => p.category !== "payment")]); onChanged?.(); }} />
          {webhooks.length > 0 ? (
            <Card className="space-y-2">
              <CardTitle>Latest messages from Razorpay</CardTitle>
              <ul className="space-y-1.5 text-xs">
                {webhooks.slice(0, 8).map((wh) => (
                  <li key={wh.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-bg-subtle)] px-2.5 py-1.5">
                    <span><span className="font-mono">{wh.eventType}</span> · {new Date(wh.receivedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
                    <StatusBadge tone={wh.reconciliationStatus === "matched" ? "active" : "warning"} label={wh.reconciliationStatus} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {/* Messaging & Durable Reminders */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MailCheck className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                <div>
                  <CardTitle>SMS / WhatsApp / Email &amp; Durable Reminder Queue</CardTitle>
                  <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                    Respects per-member opt-in consent, persists retries with exponential backoff, and records provider delivery IDs.
                  </p>
                </div>
              </div>
              <StatusBadge tone={msgItem?.enabled ? "active" : "neutral"} label={msgItem?.enabled ? "Connected" : "Not connected"} />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="m5-msg-provider" className="mb-1 block text-xs font-medium">
                  Channel Gateway
                </label>
                <select
                  id="m5-msg-provider"
                  value={msgProvider}
                  disabled={!isOwner}
                  onChange={(e) => setMsgProvider(e.target.value)}
                  className="field field-sm text-xs"
                >
                  <option value="webhook">HTTPS Messaging Relay</option>
                  <option value="gupshup">Gupshup WhatsApp/SMS</option>
                  <option value="twilio">Twilio</option>
                  <option value="resend">Resend Email</option>
                </select>
              </div>
              <div>
                <label htmlFor="m5-msg-url" className="mb-1 block text-xs font-medium">
                  HTTPS Endpoint URL
                </label>
                <input
                  id="m5-msg-url"
                  type="url"
                  value={msgUrl}
                  disabled={!isOwner}
                  onChange={(e) => setMsgUrl(e.target.value)}
                  placeholder="https://relay.youracademy.com/send"
                  className="field field-sm text-xs"
                />
              </div>
              <div>
                <label htmlFor="m5-msg-secret" className="mb-1 block text-xs font-medium">
                  Bearer Token / Key {msgItem?.secretMask ? `(${msgItem.secretMask})` : ""}
                </label>
                <input
                  id="m5-msg-secret"
                  type="password"
                  value={msgSecret}
                  disabled={!isOwner}
                  onChange={(e) => setMsgSecret(e.target.value)}
                  placeholder={msgItem?.secretMask ? "Leave blank to keep…" : "Enter bearer secret…"}
                  className="field field-sm font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={msgEnabled} disabled={!isOwner} onChange={(e) => setMsgEnabled(e.target.checked)} />
                <span>Enable messaging dispatch</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {msgItem?.enabled ? (
                  <Button type="button" variant="secondary" size="sm" loading={dispatching} onClick={() => void handleDispatchReminders()}>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Dispatch Due Queue</span>
                  </Button>
                ) : null}
                {isOwner ? (
                  <Button
                    type="button"
                    size="sm"
                    loading={busyCategory === "messaging"}
                    onClick={() =>
                      void saveProvider("messaging", {
                        provider: msgProvider,
                        ...(msgUrl.trim() ? { endpointUrl: msgUrl.trim() } : {}),
                        ...(msgSecret.trim() ? { secret: msgSecret.trim() } : {}),
                        enabled: msgEnabled,
                      })
                    }
                  >
                    <span>Save messaging gateway</span>
                  </Button>
                ) : null}
              </div>
            </div>

            {reminders.length > 0 ? (
              <ul className="space-y-1.5 border-t border-[var(--color-border)] pt-2 text-xs">
                {reminders.slice(0, 8).map((rem) => (
                  <li key={rem.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-bg-subtle)] px-2.5 py-1.5">
                    <span>
                      {rem.memberName} ({rem.channel.toUpperCase()}) · {rem.templateKey}
                    </span>
                    <StatusBadge tone={rem.status === "sent" ? "active" : rem.status === "failed" ? "danger" : "neutral"} label={rem.status} />
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </>
      )}
    </div>
  );
}
