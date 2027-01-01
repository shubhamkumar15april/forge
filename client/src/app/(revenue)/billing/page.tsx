"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, FileText, Plus, Wallet } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { SortableTh, useTableSort } from "@/components/ui/data-table-tools";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterBar, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter, useShownRows } from "@/components/ui/list-footer";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonRows } from "@/components/ui/skeleton";
import { invoicePaymentStatus, StatusBadge } from "@/components/ui/status-badge";
import { SummaryCard } from "@/components/ui/summary-card";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { MemberCombobox } from "@/components/members/member-combobox";
import { cn } from "@/lib/utils";
import { can } from "@/lib/access/permissions";
import { EMPTY_PAYMENT_DETAILS, PaymentDetailsFields, paymentDetailsBody } from "@/components/billing/payment-details-fields";
import { paymentMethodLabel } from "@/lib/payments";

interface ServerInvoiceRow {
  id: string;
  number: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  issueDate: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  allocatedMinor: number;
  outstandingMinor: number;
  currency: string;
}

interface ServerPaymentRow {
  id: string;
  memberId: string;
  memberName?: string | null;
  memberCode?: string | null;
  amountMinor: number;
  refundedMinor: number;
  allocatedMinor: number;
  unallocatedMinor: number;
  currency: string;
  method: string;
  externalReference: string | null;
  receivedByName?: string | null;
  note?: string | null;
  gatewayMethod?: string | null;
}

type InvoiceTab = "outstanding" | "paid" | "all";
const INVOICE_TABS = [
  { value: "outstanding", label: "Outstanding" },
  { value: "paid", label: "Paid" },
  { value: "all", label: "All invoices" },
] as const;

function ServerBillingView() {
  const { user, authenticated, apiFetch } = useSession();
  const canExport = can(user, "reports.view");
  const { getSectionView } = useCustomization();
  const bilView = getSectionView("billing");
  const [invoices, setInvoices] = useState<ServerInvoiceRow[]>([]);
  const [nextInvCursor, setNextInvCursor] = useState<string | null>(null);
  const [loadingMoreInv, setLoadingMoreInv] = useState(false);
  const [payments, setPayments] = useState<ServerPaymentRow[]>([]);
  const [nextPayCursor, setNextPayCursor] = useState<string | null>(null);
  const [loadingMorePay, setLoadingMorePay] = useState(false);
  const [loadingBilling, setLoadingBilling] = useState(true);
  const [currency, setCurrency] = useState("INR");
  const [branchOutstandingMinor, setBranchOutstandingMinor] = useState<number | null>(null);
  const [recordingOpen, setRecordingOpen] = useState(false);
  const [memberId, setMemberId] = useState("");
  const [amountRupees, setAmountRupees] = useState("1000");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const tab: InvoiceTab =
    manualTab ?? (bilView.defaultFilter === "paid" || bilView.defaultFilter === "all" ? bilView.defaultFilter : "outstanding");
  const [searchInv, setSearchInv] = useState("");
  const [debouncedSearchInv, setDebouncedSearchInv] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchInv(searchInv.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInv]);

  const loadBilling = useCallback(async () => {
    try {
      const invQs = new URLSearchParams({ limit: String(bilView.pageSize), status: tab });
      if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
      const [i, p, ov] = await Promise.all([
        apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(`/api/v1/invoices?${invQs.toString()}`),
        apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(`/api/v1/payments?limit=${bilView.pageSize}`),
        apiFetch<{ currency: string; outstandingMinor?: number }>("/api/v1/overview"),
      ]);
      setInvoices(i.data.items);
      setNextInvCursor(i.data.nextCursor ?? null);
      setPayments(p.data.items);
      setNextPayCursor(p.data.nextCursor ?? null);
      setCurrency(ov.data.currency);
      if (typeof ov.data.outstandingMinor === "number") setBranchOutstandingMinor(ov.data.outstandingMinor);
    } catch {
      // ignore
    }
  }, [apiFetch, bilView.pageSize, debouncedSearchInv, tab]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const invQs = new URLSearchParams({ limit: String(bilView.pageSize), status: tab });
    if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
    Promise.all([
      apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(`/api/v1/invoices?${invQs.toString()}`),
      apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(`/api/v1/payments?limit=${bilView.pageSize}`),
      apiFetch<{ currency: string; outstandingMinor?: number }>("/api/v1/overview"),
    ])
      .then(([i, p, ov]) => {
        if (!active) return;
        setInvoices(i.data.items);
        setNextInvCursor(i.data.nextCursor ?? null);
        setPayments(p.data.items);
        setNextPayCursor(p.data.nextCursor ?? null);
        setCurrency(ov.data.currency);
        if (typeof ov.data.outstandingMinor === "number") setBranchOutstandingMinor(ov.data.outstandingMinor);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingBilling(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, bilView.pageSize, debouncedSearchInv, tab]);

  const loadMoreInvoices = async () => {
    if (!nextInvCursor || loadingMoreInv) return;
    setLoadingMoreInv(true);
    try {
      const invQs = new URLSearchParams({
        limit: String(bilView.pageSize),
        status: tab,
        cursor: nextInvCursor,
      });
      if (debouncedSearchInv) invQs.set("q", debouncedSearchInv);
      const { data } = await apiFetch<{ items: ServerInvoiceRow[]; nextCursor?: string | null }>(
        `/api/v1/invoices?${invQs.toString()}`,
      );
      setInvoices((prev) => [...prev, ...data.items]);
      setNextInvCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMoreInv(false);
    }
  };

  const loadMorePayments = async () => {
    if (!nextPayCursor || loadingMorePay) return;
    setLoadingMorePay(true);
    try {
      const payQs = new URLSearchParams({
        limit: String(bilView.pageSize),
        cursor: nextPayCursor,
      });
      const { data } = await apiFetch<{ items: ServerPaymentRow[]; nextCursor?: string | null }>(
        `/api/v1/payments?${payQs.toString()}`,
      );
      setPayments((prev) => [...prev, ...data.items]);
      setNextPayCursor(data.nextCursor ?? null);
    } catch {
      // ignore
    } finally {
      setLoadingMorePay(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    if (!memberId) {
      setFormError("Select a student from the search list first.");
      return;
    }
    setSubmitting(true);
    const amountMinor = Math.round(Number(amountRupees) * 100);
    try {
      const { data } = await apiFetch<{ payment: { amountMinor: number; currency: string; unallocatedMinor: number } }>(
        "/api/v1/payments",
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: {
            memberId,
            amountMinor,
            currency,
            ...paymentDetailsBody(details),
            allocations: null,
          },
        },
      );
      setDetails(EMPTY_PAYMENT_DETAILS);
      setRecordingOpen(false);
      setToastMsg(
        `Recorded payment (${formatMoneyMinor(data.payment.amountMinor, data.payment.currency)}). Unallocated credit: ${formatMoneyMinor(data.payment.unallocatedMinor, data.payment.currency)}.`,
      );
      await loadBilling();
    } catch (err) {
      setFormError(err instanceof ApiProblemError ? err.message : "Payment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const outstandingInvoices = invoices.filter((i) => i.status !== "void" && i.outstandingMinor > 0);
  const outstandingMinor = branchOutstandingMinor ?? outstandingInvoices.reduce((s, i) => s + i.outstandingMinor, 0);
  const paymentsReceivedMinor = payments.reduce((s, p) => s + (p.amountMinor - p.refundedMinor), 0);
  const totalBilledMinor = Math.max(
    outstandingMinor + paymentsReceivedMinor,
    invoices.filter((i) => i.status !== "void").reduce((s, i) => s + i.totalMinor, 0),
  );
  const collectionPct = totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

  const filteredInvoices = useMemo(() => {
    const q = searchInv.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (!q) return true;
      const memberLabel = `${inv.memberName ?? ""} ${inv.memberCode ?? ""}`.toLowerCase();
      return inv.number.toLowerCase().includes(q) || memberLabel.includes(q);
    });
  }, [invoices, searchInv]);

  const invoiceAccessors = useMemo(
    () => ({
      number: (inv: ServerInvoiceRow) => inv.number,
      member: (inv: ServerInvoiceRow) => inv.memberName ?? inv.memberId,
      issueDate: (inv: ServerInvoiceRow) => inv.issueDate,
      status: (inv: ServerInvoiceRow) => inv.status,
      amount: (inv: ServerInvoiceRow) => inv.totalMinor,
    }),
    [],
  );
  const { sort: invSort, toggleSort: toggleInvSort, sortedRows: sortedInvoices } = useTableSort(filteredInvoices, invoiceAccessors);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing"
        subtitle="Track what is owed and reconcile payments received. Desk payments are recorded by staff; online ones are confirmed by Razorpay."
        actions={
          <div className="flex flex-wrap gap-2">
            <ViewCustomizer
              sectionKey="billing"
              title="Billing"
              columns={[
                { id: "issueDate", label: "Issue date" },
                { id: "status", label: "Status badge" },
                { id: "amount", label: "Amount" },
              ]}
              filterOptions={[
                { value: "outstanding", label: "Outstanding invoices" },
                { value: "paid", label: "Paid invoices" },
                { value: "all", label: "All invoices" },
              ]}
              onApplyFilter={(f) => setManualTab(f as InvoiceTab)}
            />
            {canExport ? (
              <Button asChild variant="secondary">
                <Link href="/reports">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export invoices</span>
                </Link>
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={() => {
                setFormError(null);
                setRecordingOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Record payment</span>
            </Button>
          </div>
        }
      />

      <section aria-label="Billing summary" className="stat-strip sm:grid-cols-3">
        <SummaryCard
          label="Outstanding balance"
          value={formatMoneyMinor(outstandingMinor, currency)}
          hint={`${outstandingInvoices.length} unpaid invoice${outstandingInvoices.length === 1 ? "" : "s"}`}
          tone={outstandingMinor > 0 ? "warning" : "neutral"}
        />
        <SummaryCard
          label="Payments received"
          value={formatMoneyMinor(paymentsReceivedMinor, currency)}
          hint="All recorded payments"
        />
        <SummaryCard
          label="Collection rate"
          value={`${collectionPct}%`}
          hint="By invoice amount"
          tone={collectionPct >= 80 ? "success" : "neutral"}
        />
      </section>

      <Card className="space-y-4">
        <FilterBar
          active={Boolean(searchInv.trim())}
          onClear={() => setSearchInv("")}
          view={
            <SegmentedControl label="Invoice filter" value={tab} options={INVOICE_TABS} onChange={(v) => setManualTab(v)} />
          }
        >
          <SearchField
            label="Search invoices by student"
            placeholder="Search invoices by student"
            value={searchInv}
            onChange={setSearchInv}
          />
        </FilterBar>

        {loadingBilling && invoices.length === 0 ? (
          <SkeletonRows label="invoices" rows={5} avatar />
        ) : filteredInvoices.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No invoices match this filter."
            description={searchInv.trim() ? "Try another name or clear your search." : "Invoices appear here when enrolments or fees are billed."}
          />
        ) : (
          <>
            <TableRegion label="Invoices table">
              <table className="data-table">
                <thead>
                  <tr>
                    <SortableTh column="number" label="Invoice" sort={invSort} onToggle={toggleInvSort} className="col-sticky" />
                    <SortableTh column="member" label="Student" sort={invSort} onToggle={toggleInvSort} />
                    {!bilView.hiddenColumns.includes("issueDate") ? (
                      <SortableTh column="issueDate" label="Issue date" sort={invSort} onToggle={toggleInvSort} className="cell-wide" />
                    ) : null}
                    {!bilView.hiddenColumns.includes("status") ? (
                      <SortableTh column="status" label="Status" sort={invSort} onToggle={toggleInvSort} />
                    ) : null}
                    {!bilView.hiddenColumns.includes("amount") ? (
                      <SortableTh column="amount" label="Amount" sort={invSort} onToggle={toggleInvSort} align="right" />
                    ) : null}
                    <th className="text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedInvoices.map((inv) => {
                    const memberName = inv.memberName
                      ? inv.memberCode
                        ? `${inv.memberName} (${inv.memberCode})`
                        : inv.memberName
                      : inv.memberId;
                    const cellPad = bilView.density === "compact" ? "!py-2" : "";
                    const invBadge = invoicePaymentStatus(inv.status, inv.outstandingMinor);
                    return (
                      <tr key={inv.id} className="stack-row">
                        <td className={cn("cell-detail col-sticky", cellPad)}>
                          <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--color-text-primary)]">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            {inv.number}
                          </span>
                        </td>
                        <td className={cn("cell-lead font-medium text-[var(--color-text-primary)]", cellPad)}>{memberName}</td>
                        {!bilView.hiddenColumns.includes("issueDate") ? (
                          <td className={cn("cell-wide cell-note tabular-nums text-xs text-[var(--color-text-secondary)]", cellPad)}>
                            {inv.issueDate}
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("status") ? (
                          <td className={cn("cell-state", cellPad)}>
                            <StatusBadge tone={invBadge.tone} label={invBadge.label} />
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("amount") ? (
                          <td className={cn("cell-figure tabular-nums text-right font-semibold text-[var(--color-text-primary)]", cellPad)}>
                            {formatMoneyMinor(
                              inv.outstandingMinor > 0 ? inv.outstandingMinor : inv.totalMinor,
                              inv.currency,
                            )}
                          </td>
                        ) : null}
                        <td className={cn("cell-action text-right whitespace-nowrap", cellPad)}>
                          <Link
                            href={`/billing/invoices/${inv.id}`}
                            className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                          >
                            View invoice
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableRegion>
            <ListFooter
              shown={filteredInvoices.length}
              hasMore={Boolean(nextInvCursor)}
              loading={loadingMoreInv}
              onMore={() => void loadMoreInvoices()}
              label="Load more invoices"
            />
          </>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Payments ({payments.length})</CardTitle>
          <Button type="button" variant="secondary" size="sm" onClick={() => setRecordingOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Record payment</span>
          </Button>
        </div>
        {loadingBilling && payments.length === 0 ? (
          <SkeletonRows label="payments" rows={4} avatar />
        ) : payments.length === 0 ? (
          <EmptyState icon={Wallet} title="No payments recorded yet." description="Record a desk payment to see receipts and allocations here." />
        ) : (
          <>
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {payments.map((pay) => {
                const memberName = pay.memberName
                  ? pay.memberCode
                    ? `${pay.memberName} (${pay.memberCode})`
                    : pay.memberName
                  : `${pay.id.slice(0, 12)}...`;
                return (
                  <li key={pay.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={memberName} />
                      <div className="min-w-0">
                        <Link href={`/billing/payments/${pay.id}`} className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline">
                          {memberName}
                        </Link>
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {[paymentMethodLabel(pay.method, pay.gatewayMethod), pay.receivedByName ? `taken by ${pay.receivedByName}` : null, pay.note ?? pay.externalReference].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                      <p className="tabular-nums text-[var(--color-text-secondary)]">
                        {pay.unallocatedMinor > 0
                          ? `Unallocated: ${formatMoneyMinor(pay.unallocatedMinor, pay.currency)}`
                          : "Fully allocated"}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <ListFooter
              shown={payments.length}
              hasMore={Boolean(nextPayCursor)}
              loading={loadingMorePay}
              onMore={() => void loadMorePayments()}
              label="Load more payments"
            />
          </>
        )}
      </Card>

      <FormSheet
        open={recordingOpen}
        onOpenChange={setRecordingOpen}
        title="Record manual payment"
        description="Recorded manually. Not verified by a bank or payment provider."
        error={formError}
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <MemberCombobox
            id="bil-payment-member"
            label="Student"
            required
            value={memberId}
            onChange={(nextId) => setMemberId(nextId)}
            placeholder="Search student by name, code, or phone…"
          />

          <div>
            <label htmlFor="bil-pay-amt" className="mb-1 block text-xs font-medium">Amount ({currency})</label>
            <MoneyInput
              id="bil-pay-amt"
              required
              symbol={currency === "INR" ? "₹" : ""}
              value={amountRupees}
              onValueChange={setAmountRupees}
              className="field-sm"
            />
          </div>

          <div className="grid gap-3 @sm:grid-cols-2">
            <PaymentDetailsFields idPrefix="bil-pay" value={details} onChange={setDetails} noteClassName="@sm:col-span-2" />
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant="secondary" onClick={() => setRecordingOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>Record</Button>
          </div>
        </form>
      </FormSheet>

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

function DemoBillingView() {
  const { state, getInvoiceOutstandingMinor, getPaymentUnallocatedMinor, recordPayment } = useDemoStore();
  const { prefs } = useCustomization();
  const bilView = prefs.views.billing;

  const [recordingOpen, setRecordingOpen] = useState(false);
  const [memberId, setMemberId] = useState(state.members.find((m) => m.status !== "anonymized")?.id ?? "");
  const [amountRupees, setAmountRupees] = useState("1000");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [manualTab, setManualTab] = useState<InvoiceTab | null>(null);
  const defaultTab = bilView.defaultFilter;
  const tab = useMemo<InvoiceTab>(
    () => manualTab ?? (defaultTab === "paid" || defaultTab === "all" ? defaultTab : "outstanding"),
    [manualTab, defaultTab],
  );
  const [searchInv, setSearchInv] = useState("");

  const handleRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const amountMinor = Math.round(Number(amountRupees) * 100);
    const res = recordPayment({
      memberId,
      amountMinor,
      ...paymentDetailsBody(details),
    });
    if (res.ok && res.data) {
      setDetails(EMPTY_PAYMENT_DETAILS);
      setRecordingOpen(false);
      setToastMsg(
        `Recorded demo payment (${formatMoneyMinor(res.data.amountMinor, res.data.currency)}). Auto-allocated to oldest open invoice(s).`,
      );
    } else {
      setFormError(res.error ?? "Payment failed.");
    }
  };

  const outstandingInvoices = state.invoices.filter(
    (inv) => inv.status !== "void" && getInvoiceOutstandingMinor(inv.id) > 0,
  );
  const outstandingMinor = outstandingInvoices.reduce((s, inv) => s + getInvoiceOutstandingMinor(inv.id), 0);
  const paymentsReceivedMinor =
    state.payments.reduce((s, p) => s + p.amountMinor, 0) -
    state.refunds.reduce((s, r) => s + r.amountMinor, 0);
  const totalBilledMinor = state.invoices
    .filter((i) => i.status !== "void")
    .reduce((s, i) => s + i.totalMinor, 0);
  const collectionPct = totalBilledMinor > 0 ? Math.min(100, Math.round((paymentsReceivedMinor / totalBilledMinor) * 100)) : 0;

  const filteredInvoices = useMemo(() => {
    const q = searchInv.trim().toLowerCase();
    return state.invoices
      .filter((inv) => {
        const out = getInvoiceOutstandingMinor(inv.id);
        if (tab === "outstanding") return inv.status !== "void" && out > 0;
        if (tab === "paid") return inv.status === "paid";
        return true;
      })
      .filter((inv) => {
        if (!q) return true;
        const member = state.members.find((m) => m.id === inv.memberId);
        const name = member ? `${member.firstName} ${member.lastName}`.toLowerCase() : "";
        return inv.number.toLowerCase().includes(q) || name.includes(q);
      });
  }, [getInvoiceOutstandingMinor, searchInv, state.invoices, state.members, tab]);

  const { rows: visibleInvoices, footer: invoiceFooter } = useShownRows(filteredInvoices, Math.max(1, bilView.pageSize));
  const { rows: visiblePayments, footer: paymentFooter } = useShownRows(state.payments, Math.max(1, bilView.pageSize));

  const demoInvAccessors = useMemo(
    () => ({
      number: (inv: (typeof visibleInvoices)[number]) => inv.number,
      member: (inv: (typeof visibleInvoices)[number]) => {
        const m = state.members.find((x) => x.id === inv.memberId);
        return m ? `${m.firstName} ${m.lastName}` : inv.memberId;
      },
      issueDate: (inv: (typeof visibleInvoices)[number]) => inv.issueDate,
      status: (inv: (typeof visibleInvoices)[number]) => inv.status,
      amount: (inv: (typeof visibleInvoices)[number]) => {
        const outstanding = getInvoiceOutstandingMinor(inv.id);
        return outstanding > 0 ? outstanding : inv.totalMinor;
      },
    }),
    [getInvoiceOutstandingMinor, state.members],
  );
  const { sort: demoInvSort, toggleSort: toggleDemoInvSort, sortedRows: sortedDemoInvoices } = useTableSort(
    visibleInvoices,
    demoInvAccessors,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing"
        subtitle="Track what is owed and reconcile payments received. Demo payment — not verified by a bank or payment provider."
        actions={
          <>
            <ViewCustomizer
              sectionKey="billing"
              title="Billing"
              columns={[
                { id: "issueDate", label: "Issue date" },
                { id: "status", label: "Status badge" },
                { id: "amount", label: "Amount" },
              ]}
              filterOptions={[
                { value: "outstanding", label: "Outstanding invoices" },
                { value: "paid", label: "Paid invoices" },
                { value: "all", label: "All invoices" },
              ]}
              onApplyFilter={(f) => setManualTab(f as InvoiceTab)}
            />
            <Button
              type="button"
              onClick={() => {
                setFormError(null);
                setRecordingOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Record payment</span>
            </Button>
          </>
        }
      />

      <section aria-label="Billing summary" className="stat-strip sm:grid-cols-3">
        <SummaryCard
          label="Outstanding balance"
          value={formatMoneyMinor(outstandingMinor, state.branch.currency)}
          hint={`${outstandingInvoices.length} unpaid invoice${outstandingInvoices.length === 1 ? "" : "s"}`}
          tone={outstandingMinor > 0 ? "warning" : "neutral"}
        />
        <SummaryCard
          label="Payments received"
          value={formatMoneyMinor(paymentsReceivedMinor, state.branch.currency)}
          hint="All recorded payments"
        />
        <SummaryCard
          label="Collection rate"
          value={`${collectionPct}%`}
          hint="By invoice amount"
          tone={collectionPct >= 80 ? "success" : "neutral"}
        />
      </section>

      <Card className="space-y-4">
        <FilterBar
          active={Boolean(searchInv.trim())}
          onClear={() => setSearchInv("")}
          view={
            <SegmentedControl label="Invoice filter" value={tab} options={INVOICE_TABS} onChange={(v) => setManualTab(v)} />
          }
        >
          <SearchField
            label="Search invoices by student"
            placeholder="Search invoices by student"
            value={searchInv}
            onChange={setSearchInv}
          />
        </FilterBar>

        {visibleInvoices.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No invoices match this filter."
            description={searchInv.trim() ? "Try another name or clear your search." : "Invoices appear here when enrolments or fees are billed."}
          />
        ) : (
          <>
            <TableRegion label="Invoices table">
              <table className="data-table">
                <thead>
                  <tr>
                    <SortableTh column="number" label="Invoice" sort={demoInvSort} onToggle={toggleDemoInvSort} className="col-sticky" />
                    <SortableTh column="member" label="Student" sort={demoInvSort} onToggle={toggleDemoInvSort} />
                    {!bilView.hiddenColumns.includes("issueDate") ? (
                      <SortableTh column="issueDate" label="Issue date" sort={demoInvSort} onToggle={toggleDemoInvSort} className="cell-wide" />
                    ) : null}
                    {!bilView.hiddenColumns.includes("status") ? (
                      <SortableTh column="status" label="Status" sort={demoInvSort} onToggle={toggleDemoInvSort} />
                    ) : null}
                    {!bilView.hiddenColumns.includes("amount") ? (
                      <SortableTh column="amount" label="Amount" sort={demoInvSort} onToggle={toggleDemoInvSort} align="right" />
                    ) : null}
                    <th className="text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedDemoInvoices.map((inv) => {
                    const member = state.members.find((m) => m.id === inv.memberId);
                    const outstanding = getInvoiceOutstandingMinor(inv.id);
                    const cellPad = bilView.density === "compact" ? "!py-2" : "";
                    const invBadge = invoicePaymentStatus(inv.status, outstanding);
                    return (
                      <tr key={inv.id} className="stack-row">
                        <td className={cn("cell-detail col-sticky", cellPad)}>
                          <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--color-text-primary)]">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            {inv.number}
                          </span>
                        </td>
                        <td className={cn("cell-lead font-medium text-[var(--color-text-primary)]", cellPad)}>
                          {member ? `${member.firstName} ${member.lastName}` : inv.memberId}
                        </td>
                        {!bilView.hiddenColumns.includes("issueDate") ? (
                          <td className={cn("cell-wide cell-note tabular-nums text-xs text-[var(--color-text-secondary)]", cellPad)}>
                            {inv.issueDate}
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("status") ? (
                          <td className={cn("cell-state", cellPad)}>
                            <StatusBadge tone={invBadge.tone} label={invBadge.label} />
                          </td>
                        ) : null}
                        {!bilView.hiddenColumns.includes("amount") ? (
                          <td className={cn("cell-figure tabular-nums text-right font-semibold text-[var(--color-text-primary)]", cellPad)}>
                            {formatMoneyMinor(outstanding > 0 ? outstanding : inv.totalMinor, inv.currency)}
                          </td>
                        ) : null}
                        <td className={cn("cell-action text-right whitespace-nowrap", cellPad)}>
                          <Link
                            href={`/billing/invoices/${inv.id}`}
                            className="text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                          >
                            View invoice
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableRegion>
            <ListFooter {...invoiceFooter} label="Show more invoices" />
          </>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Payments ({state.payments.length})</CardTitle>
          <Button type="button" variant="secondary" size="sm" onClick={() => setRecordingOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Record payment</span>
          </Button>
        </div>
        {state.payments.length === 0 ? (
          <EmptyState icon={Wallet} title="No payments recorded yet." description="Record a demo payment to see receipts and allocations here." />
        ) : (
          <>
            <ul className="divide-y divide-[var(--color-border)] text-sm">
              {visiblePayments.map((pay) => {
                const member = state.members.find((m) => m.id === pay.memberId);
                const memberName = member ? `${member.firstName} ${member.lastName}` : pay.memberId;
                const unalloc = getPaymentUnallocatedMinor(pay.id);
                return (
                  <li key={pay.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={memberName} />
                      <div className="min-w-0">
                        <Link href={`/billing/payments/${pay.id}`} className="block truncate font-semibold text-[var(--color-accent-text)] hover:underline">
                          {memberName}
                        </Link>
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {[paymentMethodLabel(pay.method, pay.gatewayMethod), pay.receivedByName ? `taken by ${pay.receivedByName}` : null, pay.note ?? pay.externalReference].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <p className="tabular-nums font-semibold">{formatMoneyMinor(pay.amountMinor, pay.currency)}</p>
                      <p className="tabular-nums text-[var(--color-text-secondary)]">
                        {unalloc > 0
                          ? `Unallocated: ${formatMoneyMinor(unalloc, pay.currency)}`
                          : "Fully allocated"}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <ListFooter {...paymentFooter} label="Show more payments" />
          </>
        )}
      </Card>

      <FormSheet
        open={recordingOpen}
        onOpenChange={setRecordingOpen}
        title="Record manual payment (Demo)"
        description="Demo payment — not a real transaction. Recorded manually. Not verified by a bank or payment provider."
        error={formError}
      >
        <Notice tone="warning" className="text-xs">
          Demo payment — not verified by a bank or payment provider.
        </Notice>
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <MemberCombobox
            id="demo-bill-mem"
            label="Student"
            value={memberId}
            onChange={(nextId) => setMemberId(nextId)}
            placeholder="Search student by name, code, or phone…"
            localOptions={state.members
              .filter((m) => m.status !== "anonymized")
              .map((m) => ({
                id: m.id,
                memberCode: m.memberCode,
                displayName: `${m.firstName} ${m.lastName}`,
                phone: m.phone,
                accessStatus: m.status,
              }))}
          />

          <div>
            <label htmlFor="demo-bil-pay-amt" className="mb-1 block text-xs font-medium">Amount ({state.branch.currency})</label>
            <MoneyInput
              id="demo-bil-pay-amt"
              required
              symbol={state.branch.currency === "INR" ? "₹" : ""}
              value={amountRupees}
              onValueChange={setAmountRupees}
              className="field-sm"
            />
          </div>

          <div className="grid gap-3 @sm:grid-cols-2">
            <PaymentDetailsFields idPrefix="demo-bil-pay" value={details} onChange={setDetails} noteClassName="@sm:col-span-2" />
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant="secondary" onClick={() => setRecordingOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Record</Button>
          </div>
        </form>
      </FormSheet>

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

export default function BillingPage() {
  return isDemoMode() ? <DemoBillingView /> : <ServerBillingView />;
}
