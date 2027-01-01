"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonLines } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { can } from "@/lib/access/permissions";
import { paymentMethodLabel } from "@/lib/payments";

interface ServerPaymentDetail {
  id: string;
  memberId: string;
  amountMinor: number;
  netAllocatedMinor: number;
  refundedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  disclaimer: string;
  receivedAt: string;
  externalReference: string | null;
  receivedByName: string | null;
  note: string | null;
  gatewayMethod: string | null;
  gatewayFeeMinor: number | null;
  allocations: { id: string; invoiceId: string; amountMinor: number }[];
}

/** Who took the money, how it was paid and what was noted. */
function PaymentFacts({ pay }: {
  pay: { receivedAt: string; method: string; gatewayMethod?: string | null; gatewayFeeMinor?: number | null; receivedByName?: string | null; externalReference: string | null; note?: string | null; currency: string };
}) {
  const rows: [string, string | null][] = [
    ["Received", new Date(pay.receivedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })],
    ["Paid by", paymentMethodLabel(pay.method, pay.gatewayMethod)],
    ["Taken by", pay.receivedByName ?? (pay.method === "razorpay" ? "Razorpay, automatically" : "Not recorded")],
    ["Reference", pay.externalReference],
    ["Gateway fee", pay.gatewayFeeMinor ? formatMoneyMinor(pay.gatewayFeeMinor, pay.currency) : null],
    ["Note", pay.note ?? null],
  ];
  return (
    <>
      <CardTitle>Payment details</CardTitle>
      <dl className="mt-3 space-y-2 text-sm">
        {rows.filter((row) => row[1]).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="shrink-0">{label}</dt>
            <dd className="min-w-0 text-right break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ServerPaymentDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [pay, setPay] = useState<ServerPaymentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refundRupees, setRefundRupees] = useState("500");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await apiFetch<ServerPaymentDetail>(`/api/v1/payments/${id}`);
      setPay(data);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerPaymentDetail>(`/api/v1/payments/${id}`)
      .then(({ data }) => {
        if (active) {
          setPay(data);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load payment.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!pay) {
    return (
      <div className="space-y-4">
        <PageHeader title="Payment" backHref="/billing" backLabel="Billing" />
        {loadError ? (
          <Notice tone="error">{loadError}</Notice>
        ) : (
          <SkeletonLines label="Loading payment" />
        )}
      </div>
    );
  }

  const refundMinor = Math.max(0, Math.round(Number(refundRupees || "0") * 100));
  const excessOverUnalloc = Math.max(0, refundMinor - pay.unallocatedMinor);
  const netByInvoice = new Map<string, number>();
  for (const a of pay.allocations) {
    netByInvoice.set(a.invoiceId, (netByInvoice.get(a.invoiceId) ?? 0) + a.amountMinor);
  }
  const autoDeallocs: { invoiceId: string; amountMinor: number }[] = [];
  let rem = excessOverUnalloc;
  for (const [invoiceId, net] of netByInvoice.entries()) {
    if (rem <= 0 || net <= 0) continue;
    const take = Math.min(rem, net);
    autoDeallocs.push({ invoiceId, amountMinor: take });
    rem -= take;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Payment ${pay.id.slice(0, 14)}...`}
        subtitle={pay.disclaimer}
        backHref="/billing"
        backLabel="Billing"
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="stat-strip grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Original amount" value={formatMoneyMinor(pay.amountMinor, pay.currency)} />
        <SummaryCard label="Net allocated" value={formatMoneyMinor(pay.netAllocatedMinor, pay.currency)} />
        <SummaryCard label="Refunded" value={formatMoneyMinor(pay.refundedMinor, pay.currency)} tone={pay.refundedMinor > 0 ? "danger" : "neutral"} />
        <SummaryCard label="Unallocated credit" value={formatMoneyMinor(pay.unallocatedMinor, pay.currency)} tone={pay.unallocatedMinor > 0 ? "success" : "neutral"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <PaymentFacts pay={pay} />
        </Card>

        <Card>
          <CardTitle>Super admin refund</CardTitle>
          {!can(user, "billing.refund") ? (
            <p className="mt-2 text-sm text-[var(--color-danger-text)]">Only Super admin accounts can create refunds.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency}) <RequiredMark />
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step="0.01"
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="field tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason <RequiredMark />
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="field"
                />
              </div>
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  if (refundMinor <= 0) {
                    setError("Enter a positive refund amount.");
                    return;
                  }
                  if (!reason.trim()) {
                    setError("Enter a refund reason before confirming.");
                    return;
                  }
                  setError(null);
                  setConfirmOpen(true);
                }}
              >
                Review refund
              </Button>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Super admin refund"
        description={`Refund ${formatMoneyMinor(refundMinor, pay.currency)} on payment ${pay.id}?`}
        consequence={`Consumes ${formatMoneyMinor(Math.min(refundMinor, pay.unallocatedMinor), pay.currency)} unallocated credit and de-allocates ${formatMoneyMinor(excessOverUnalloc, pay.currency)} from linked invoice(s).`}
        confirmLabel={`Refund ${formatMoneyMinor(refundMinor, pay.currency)}`}
        onConfirm={async () => {
          try {
            await apiFetch(`/api/v1/payments/${pay.id}/refunds`, {
              method: "POST",
              idempotencyKey: crypto.randomUUID(),
              body: {
                amountMinor: refundMinor,
                reason: reason.trim(),
                deallocations: autoDeallocs,
              },
            });
            setConfirmOpen(false);
            setError(null);
            setToast("Refund and negative allocation rows recorded.");
            await refresh();
          } catch (err) {
            setConfirmOpen(false);
            setError(err instanceof ApiProblemError ? err.message : "Refund rejected.");
          }
        }}
      />
    </div>
  );
}

function DemoPaymentDetailView({ id }: { id: string }) {
  const { state, getPaymentAllocatedMinor, getPaymentRefundedMinor, getPaymentUnallocatedMinor, refundPayment } =
    useDemoStore();

  const pay = state.payments.find((p) => p.id === id);
  const [refundRupees, setRefundRupees] = useState("500");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  if (!pay) {
    return <PageHeader title="Payment not found" backHref="/billing" backLabel="Billing" />;
  }

  const member = state.members.find((m) => m.id === pay.memberId);
  const netAlloc = getPaymentAllocatedMinor(pay.id);
  const refunded = getPaymentRefundedMinor(pay.id);
  const unalloc = getPaymentUnallocatedMinor(pay.id);
  const refundMinor = Math.max(0, Math.round(Number(refundRupees || "0") * 100));
  const excessOverUnalloc = Math.max(0, refundMinor - unalloc);

  const paymentAllocs = state.allocations.filter((a) => a.paymentId === pay.id);
  const netByInvoice = new Map<string, number>();
  for (const a of paymentAllocs) {
    netByInvoice.set(a.invoiceId, (netByInvoice.get(a.invoiceId) ?? 0) + a.amountMinor);
  }

  const autoDeallocs: { invoiceId: string; amountMinor: number }[] = [];
  let rem = excessOverUnalloc;
  for (const [invoiceId, net] of netByInvoice.entries()) {
    if (rem <= 0 || net <= 0) continue;
    const take = Math.min(rem, net);
    autoDeallocs.push({ invoiceId, amountMinor: take });
    rem -= take;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Payment ${pay.id}`}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : pay.memberId} · Demo payment — not verified by a bank`}
        backHref="/billing"
        backLabel="Billing"
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="stat-strip grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Original amount" value={formatMoneyMinor(pay.amountMinor, pay.currency)} />
        <SummaryCard label="Net allocated" value={formatMoneyMinor(netAlloc, pay.currency)} />
        <SummaryCard label="Refunded" value={formatMoneyMinor(refunded, pay.currency)} tone={refunded > 0 ? "danger" : "neutral"} />
        <SummaryCard label="Unallocated credit" value={formatMoneyMinor(unalloc, pay.currency)} tone={unalloc > 0 ? "success" : "neutral"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <PaymentFacts pay={pay} />
        </Card>

        <Card>
          <CardTitle>Super admin refund</CardTitle>
          {state.activeRole !== "owner" ? (
            <p className="mt-2 text-sm text-[var(--color-danger-text)]">Only Super admin accounts can create refunds.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="ref-amt" className="mb-1 block text-xs font-medium">
                  Refund amount ({pay.currency}) <RequiredMark />
                </label>
                <input
                  id="ref-amt"
                  type="number"
                  min="1"
                  step="0.01"
                  value={refundRupees}
                  onChange={(e) => setRefundRupees(e.target.value)}
                  className="field tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="ref-reason" className="mb-1 block text-xs font-medium">
                  Reason <RequiredMark />
                </label>
                <input
                  id="ref-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="field"
                />
              </div>
              <Button
                type="button"
                variant="danger"
                onClick={() => {
                  if (refundMinor <= 0) {
                    setError("Enter a positive refund amount.");
                    return;
                  }
                  if (!reason.trim()) {
                    setError("Enter a refund reason before confirming.");
                    return;
                  }
                  setError(null);
                  setConfirmOpen(true);
                }}
              >
                Review refund
              </Button>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Super admin refund"
        description={`Refund ${formatMoneyMinor(refundMinor, pay.currency)} on payment ${pay.id}?`}
        consequence={`Consumes ${formatMoneyMinor(Math.min(refundMinor, unalloc), pay.currency)} unallocated credit and de-allocates ${formatMoneyMinor(excessOverUnalloc, pay.currency)} from linked invoice(s).`}
        confirmLabel={`Refund ${formatMoneyMinor(refundMinor, pay.currency)}`}
        onConfirm={() => {
          const res = refundPayment({
            paymentId: pay.id,
            amountMinor: refundMinor,
            reason,
            deallocations: autoDeallocs,
          });
          if (res.ok) {
            setError(null);
            setToast("Refund and negative allocation rows recorded.");
          } else {
            setError(res.error ?? "Refund rejected.");
          }
          setConfirmOpen(false);
        }}
      />
    </div>
  );
}

export default function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoPaymentDetailView id={id} /> : <ServerPaymentDetailView id={id} />;
}
