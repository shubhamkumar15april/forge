"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Link2 } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ShareLink } from "@/components/billing/share-link";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { LINK_STATUS, shortDate, type PaymentLink } from "@/lib/online-payments";

/** On an invoice: make a payment link for what is left, send it, and see whether it was paid. */
export function PaymentLinkCard({ invoice, onPaid }: {
  invoice: { id: string; number: string; outstandingMinor: number; currency: string };
  onPaid: () => void;
}) {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [link, setLink] = useState<PaymentLink | null>(null);
  const [sms, setSms] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ text: string; off: boolean } | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    apiFetch<{ items: PaymentLink[] }>(`/api/v1/payment-links?invoiceId=${encodeURIComponent(invoice.id)}&limit=1`)
      .then(({ data }) => { if (active) setLink(data.items[0] ?? null); })
      .catch(() => {});
    return () => { active = false; };
  }, [apiFetch, authenticated, demo, invoice.id]);

  const run = useCallback(async (name: string, path: string, body?: object) => {
    setBusy(name);
    setProblem(null);
    try {
      if (demo) {
        setLink(name === "make" ? {
          id: "demo-link", memberId: "", invoiceId: invoice.id, url: "https://rzp.io/rzp/example", amountMinor: invoice.outstandingMinor, currency: invoice.currency,
          status: "created", expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), paymentId: null, createdAt: new Date().toISOString(),
        } : (old) => old && { ...old, status: name === "cancel" ? "cancelled" : old.status });
        return;
      }
      const { data } = await apiFetch<PaymentLink>(path, { method: "POST", body: body ?? {} });
      setLink(data);
      if (data.status === "paid") onPaid();
    } catch (error) {
      setProblem({ text: error instanceof ApiProblemError ? error.message : "That did not work. Try again.", off: error instanceof ApiProblemError && Boolean(error.problem.type?.includes("online-payments-off")) });
    } finally {
      setBusy(null);
    }
  }, [apiFetch, demo, invoice, onPaid]);

  const open = link?.status === "created" && link.url;
  const shown = link ? LINK_STATUS[link.status] : null;

  return (
    <Card className="no-print space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
          <CardTitle>Pay online</CardTitle>
        </div>
        {shown ? <StatusBadge tone={shown.tone} label={shown.label} /> : null}
      </div>

      {open ? (
        <>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {formatMoneyMinor(link.amountMinor, link.currency)}, open until {shortDate(link.expiresAt)}. When the student pays, this invoice is marked paid and any unpaid-fee block is lifted by itself.
          </p>
          <ShareLink url={link.url!} label="Payment link" message={`Please pay ${formatMoneyMinor(link.amountMinor, link.currency)} for invoice ${invoice.number}:`} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" loading={busy === "check"} disabled={Boolean(busy)} onClick={() => void run("check", `/api/v1/payment-links/${link.id}/check`)}>Check payment</Button>
            <Button type="button" size="sm" variant="ghost" loading={busy === "cancel"} disabled={Boolean(busy)} onClick={() => void run("cancel", `/api/v1/payment-links/${link.id}/cancel`)}>Cancel link</Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs">
            <input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} />
            <span>Razorpay also sends it by SMS</span>
          </label>
          <Button type="button" size="sm" loading={busy === "make"} disabled={Boolean(busy)} onClick={() => void run("make", `/api/v1/invoices/${invoice.id}/payment-link`, { sms })}>
            Make link for {formatMoneyMinor(invoice.outstandingMinor, invoice.currency)}
          </Button>
        </div>
      )}
      {problem ? (
        <p role="alert" className="text-xs text-[var(--color-danger-text)]">
          {problem.text} {problem.off ? <Link href="/settings/integrations" className="font-semibold underline">Open settings</Link> : null}
        </p>
      ) : null}
    </Card>
  );
}
