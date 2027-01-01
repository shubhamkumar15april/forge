"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, Printer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormSheet } from "@/components/ui/form-sheet";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonLines } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { can } from "@/lib/access/permissions";
import { EMPTY_PAYMENT_DETAILS, PaymentDetailsFields, paymentDetailsBody } from "@/components/billing/payment-details-fields";
import { PaymentLinkCard } from "@/components/billing/payment-link-card";

interface ServerInvoiceDetail {
  id: string;
  number: string;
  memberId: string;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
  voidReason: string | null;
  lines: { id: string; description: string; quantity: number; amountMinor: number }[];
}

function ServerInvoiceDetailView({ id }: { id: string }) {
  const { user, authenticated, apiFetch } = useSession();
  const [inv, setInv] = useState<ServerInvoiceDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`);
      setInv(data);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerInvoiceDetail>(`/api/v1/invoices/${id}`)
      .then(({ data }) => {
        if (active) {
          setInv(data);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load invoice.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!inv) {
    return (
      <div className="space-y-4">
        <PageHeader title="Invoice" backHref="/billing" backLabel="Billing" />
        {loadError ? (
          <Notice tone="error">{loadError}</Notice>
        ) : (
          <SkeletonLines label="Loading invoice" />
        )}
      </div>
    );
  }

  const canVoid = can(user, "billing.void") && inv.status !== "void";
  const canPay = can(user, "billing.collect") && inv.status !== "void" && inv.outstandingMinor > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`Issue ${inv.issueDate} · Due ${inv.dueDate}`}
        backHref="/billing"
        backLabel="Billing"
        status={
          <StatusBadge
            tone={inv.status === "paid" ? "active" : inv.status === "void" ? "neutral" : "warning"}
            label={inv.status.replaceAll("_", " ")}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print invoice</span>
            </Button>
            {canPay ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPayMajor((inv.outstandingMinor / 100).toFixed(2).replace(/\.00$/, ""));
                  setSheetError(null);
                  setPayOpen(true);
                }}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="secondary">
              <Link href={`/members/${inv.memberId}`}>Student profile</Link>
            </Button>
            {canVoid ? (
              <Button type="button" size="sm" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="invoice-document space-y-6">
        <div className="hidden border-b border-[var(--color-border)] pb-3 print:block">
          <p className="text-lg font-semibold">{inv.number}</p>
          <p className="text-xs text-[var(--color-text-secondary)]">
            Issue {inv.issueDate} · Due {inv.dueDate} · Status {inv.status.replaceAll("_", " ")}
          </p>
        </div>

        <div className="stat-strip grid-cols-1 sm:grid-cols-3">
          <SummaryCard label="Total" value={formatMoneyMinor(inv.totalMinor, inv.currency)} />
          <SummaryCard label="Net allocated" value={formatMoneyMinor(inv.allocatedMinor, inv.currency)} tone="success" />
          <SummaryCard
            label="Outstanding"
            value={formatMoneyMinor(inv.outstandingMinor, inv.currency)}
            tone={inv.outstandingMinor > 0 ? "warning" : "neutral"}
          />
        </div>

        {canPay ? <div className="no-print"><PaymentLinkCard invoice={inv} onPaid={() => void refresh()} /></div> : null}

        <Card className="space-y-3">
          <CardTitle>Lines &amp; Totals</CardTitle>
          <TableRegion label="Invoice line items">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Description</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((line) => (
                  <tr key={line.id} className="stack-row">
                    <td className="cell-primary py-2.5">{line.description}</td>
                    <td data-label="Qty" className="py-2.5 tabular-nums sm:text-right">{line.quantity}</td>
                    <td data-label="Amount" className="py-2.5 font-medium tabular-nums sm:text-right">
                      {formatMoneyMinor(line.amountMinor, inv.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        </Card>
      </div>

      {canPay ? (
        <FormSheet
          open={payOpen}
          onOpenChange={setPayOpen}
          title={`Pay Invoice ${inv.number}`}
          description={`Outstanding: ${formatMoneyMinor(inv.outstandingMinor, inv.currency)}. Draft stays saved if closed.`}
          error={sheetError}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amountMinor = Math.round(Number(payMajor || "0") * 100);
              if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                setSheetError("Enter a positive payment amount.");
                return;
              }
              setSheetError(null);
              setPaying(true);
              try {
                await apiFetch("/api/v1/payments", {
                  method: "POST",
                  idempotencyKey: crypto.randomUUID(),
                  body: {
                    memberId: inv.memberId,
                    amountMinor,
                    currency: inv.currency,
                    ...paymentDetailsBody(details),
                    allocations: [{ invoiceId: inv.id, amountMinor: Math.min(amountMinor, inv.outstandingMinor) }],
                  },
                });
                setPayOpen(false);
                setDetails(EMPTY_PAYMENT_DETAILS);
                setToast("Payment recorded. Invoice updated.");
                await refresh();
              } catch (err) {
                setSheetError(err instanceof ApiProblemError ? err.message : "Payment failed.");
              } finally {
                setPaying(false);
              }
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="inv-pay-amt" className="mb-1 block text-xs font-medium">
                Amount ({inv.currency}) <RequiredMark />
              </label>
              <MoneyInput
                id="inv-pay-amt"
                required
                symbol={inv.currency === "INR" ? "₹" : ""}
                value={payMajor}
                onValueChange={setPayMajor}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <PaymentDetailsFields idPrefix="inv-pay" value={details} onChange={setDetails} noteClassName="sm:col-span-2" />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPayOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={paying}>
                Confirm payment
              </Button>
            </div>
          </form>
        </FormSheet>
      ) : null}

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={async () => {
          try {
            await apiFetch(`/api/v1/invoices/${inv.id}/void`, {
              method: "POST",
              body: { reason: voidReason.trim() },
            });
            setVoidOpen(false);
            setVoidReason("");
            setError(null);
            setToast("Invoice voided.");
            await refresh();
          } catch (err) {
            setVoidOpen(false);
            setError(err instanceof ApiProblemError ? err.message : "Void rejected.");
          }
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason <RequiredMark />
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="field"
        />
      </ConfirmDialog>
    </div>
  );
}

function DemoInvoiceDetailView({ id }: { id: string }) {
  const { state, getInvoiceAllocatedMinor, getInvoiceOutstandingMinor, voidInvoice, recordPayment } = useDemoStore();
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const inv = state.invoices.find((i) => i.id === id);
  if (!inv) {
    return <PageHeader title="Invoice not found" backHref="/billing" backLabel="Billing" />;
  }

  const member = state.members.find((m) => m.id === inv.memberId);
  const allocated = getInvoiceAllocatedMinor(inv.id);
  const outstanding = getInvoiceOutstandingMinor(inv.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={inv.number}
        subtitle={`${member ? `${member.firstName} ${member.lastName}` : inv.memberId} · Issue ${inv.issueDate} · Due ${inv.dueDate}`}
        backHref="/billing"
        backLabel="Billing"
        status={
          <StatusBadge
            tone={outstanding === 0 && inv.status !== "void" ? "active" : inv.status === "void" ? "neutral" : "warning"}
            label={outstanding === 0 && inv.status !== "void" ? "paid" : inv.status}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print invoice</span>
            </Button>
            {inv.status !== "void" && outstanding > 0 ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setPayMajor((outstanding / 100).toFixed(2).replace(/\.00$/, ""));
                  setSheetError(null);
                  setPayOpen(true);
                }}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
            {member ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={`/members/${member.id}`}>Student profile</Link>
              </Button>
            ) : null}
            {(state.activeRole === "owner" || state.activeRole === "manager") && inv.status !== "void" ? (
              <Button type="button" size="sm" variant="danger" onClick={() => setVoidOpen(true)}>
                Void invoice
              </Button>
            ) : null}
          </div>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="invoice-document space-y-6">
        <div className="hidden border-b border-[var(--color-border)] pb-3 print:block">
          <p className="text-lg font-semibold">{inv.number}</p>
          <p className="text-xs text-[var(--color-text-secondary)]">
            {member ? `${member.firstName} ${member.lastName}` : inv.memberId} · Issue {inv.issueDate} · Due {inv.dueDate}
          </p>
        </div>

        <div className="stat-strip grid-cols-1 sm:grid-cols-3">
          <SummaryCard label="Total" value={formatMoneyMinor(inv.totalMinor, inv.currency)} />
          <SummaryCard label="Net allocated" value={formatMoneyMinor(allocated, inv.currency)} tone="success" />
          <SummaryCard
            label="Outstanding"
            value={formatMoneyMinor(outstanding, inv.currency)}
            tone={outstanding > 0 ? "warning" : "neutral"}
          />
        </div>

        {inv.status !== "void" && outstanding > 0 ? (
          <div className="no-print">
            <PaymentLinkCard invoice={{ id: inv.id, number: inv.number, outstandingMinor: outstanding, currency: inv.currency }} onPaid={() => {}} />
          </div>
        ) : null}

        <Card className="space-y-3">
          <CardTitle>Lines &amp; Totals</CardTitle>
          <TableRegion label="Invoice line items">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Description</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((line) => (
                  <tr key={line.id} className="stack-row">
                    <td className="cell-primary py-2.5">{line.description}</td>
                    <td data-label="Qty" className="py-2.5 tabular-nums sm:text-right">{line.quantity}</td>
                    <td data-label="Amount" className="py-2.5 font-medium tabular-nums sm:text-right">
                      {formatMoneyMinor(line.amountMinor, inv.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        </Card>
      </div>

      {inv.status !== "void" && outstanding > 0 ? (
        <FormSheet
          open={payOpen}
          onOpenChange={setPayOpen}
          title={`Pay Invoice ${inv.number}`}
          description={`Outstanding: ${formatMoneyMinor(outstanding, inv.currency)}. Draft stays saved if closed.`}
          error={sheetError}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const amountMinor = Math.round(Number(payMajor || "0") * 100);
              if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                setSheetError("Enter a positive payment amount.");
                return;
              }
              const res = recordPayment({
                memberId: inv.memberId,
                amountMinor,
                ...paymentDetailsBody(details),
              });
              if (!res.ok) {
                setSheetError(res.error ?? "Payment failed.");
                return;
              }
              setPayOpen(false);
              setSheetError(null);
              setDetails(EMPTY_PAYMENT_DETAILS);
              setToast("Payment recorded. Invoice updated.");
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="demo-inv-pay-amt" className="mb-1 block text-xs font-medium">
                Amount ({inv.currency}) <RequiredMark />
              </label>
              <MoneyInput
                id="demo-inv-pay-amt"
                required
                symbol={inv.currency === "INR" ? "₹" : ""}
                value={payMajor}
                onValueChange={setPayMajor}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <PaymentDetailsFields idPrefix="demo-inv-pay" value={details} onChange={setDetails} noteClassName="sm:col-span-2" />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPayOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">
                Confirm payment
              </Button>
            </div>
          </form>
        </FormSheet>
      ) : null}

      <ConfirmDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        title={`Void ${inv.number}`}
        description="Voiding is allowed only when net allocations equal zero."
        consequence={`Invoice total ${formatMoneyMinor(inv.totalMinor, inv.currency)} will be voided.`}
        confirmLabel={`Void ${inv.number}`}
        onConfirm={() => {
          const res = voidInvoice(inv.id, voidReason);
          if (res.ok) {
            setError(null);
            setToast("Invoice voided.");
          } else {
            setError(res.error ?? "Void rejected.");
          }
          setVoidOpen(false);
        }}
      >
        <label htmlFor="void-reason" className="mb-1 block text-xs font-medium">
          Void reason <RequiredMark />
        </label>
        <input
          id="void-reason"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          className="field"
        />
      </ConfirmDialog>
    </div>
  );
}

export default function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoInvoiceDetailView id={id} /> : <ServerInvoiceDetailView id={id} />;
}
