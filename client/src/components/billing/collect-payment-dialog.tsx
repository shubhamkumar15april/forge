"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import qrcode from "qrcode-generator";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { inputClass, labelClass, mutedClass } from "@/components/batches/shared";
import { ShareLink } from "@/components/billing/share-link";
import { DEMO_COLLECTORS } from "@/demo/collectors";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { can } from "@/lib/access/permissions";
import { formatMoneyMinor } from "@/lib/format";
import type { PaymentLink } from "@/lib/online-payments";
import { DESK_PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type DeskPaymentMethod } from "@/lib/payments";

export interface NewInvoice { id: string; number: string; totalMinor: number; currency: string }

/** While the code is on screen Forge looks for the payment this often, and no longer than this. */
const LOOK_EVERY_MS = 5_000;
const LOOK_FOR_MS = 3 * 60_000;
const DONE_AFTER_MS = 2_500;

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    let d = "";
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (code.isDark(row, col)) d += `M${col + 4} ${row + 4}h1v1h-1z`;
    return { size: count + 8, path: d };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code of the payment link" className="mx-auto size-56 rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  );
}

interface Row { key: number; method: DeskPaymentMethod; amount: string; reference: string; idempotencyKey: string }
interface Collector { id: string; name: string }
const toMinor = (value: string) => Math.round((Number(value) || 0) * 100);
const asRupees = (minor: number) => String(minor / 100);

/**
 * Shown straight after a student is added: take the fee by QR code or payment
 * link, or note money taken at the desk in one or more parts. It can be left
 * for later; the invoice stays open.
 */
export function CollectPaymentDialog({ student, invoice, login, loginNote, onDone }: {
  student: { id: string; name: string; memberCode: string; phone: string };
  invoice: NewInvoice;
  login: { email: string } | null;
  loginNote: string | null;
  onDone: () => void;
}) {
  const demo = isDemoMode();
  const { user, apiFetch } = useSession();
  const { state: demoState, recordPayment } = useDemoStore();
  const me = demo ? { role: demoState.activeRole } : user;
  const mayCollect = can(me, "billing.collect");

  const [paid, setPaid] = useState(0);
  const due = Math.max(0, invoice.totalMinor - paid);
  const complete = due === 0;
  const money = (minor: number) => formatMoneyMinor(minor, invoice.currency);

  const [way, setWay] = useState<"online" | "desk">("online");
  const [link, setLink] = useState<PaymentLink | null>(null);
  const [linkProblem, setLinkProblem] = useState<{ text: string; off: boolean } | null>(null);
  const [looking, setLooking] = useState(false);
  const [checking, setChecking] = useState(false);

  const nextKey = useRef(1);
  const newRow = (amount: number): Row => ({ key: nextKey.current++, method: "cash", amount: asRupees(amount), reference: "", idempotencyKey: crypto.randomUUID() });
  const [rows, setRows] = useState<Row[]>(() => [{ key: 0, method: "cash", amount: asRupees(invoice.totalMinor), reference: "", idempotencyKey: crypto.randomUUID() }]);
  const [takenBy, setTakenBy] = useState(user?.id ?? "");
  const [people, setPeople] = useState<Collector[]>(demo ? DEMO_COLLECTORS : []);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !mayCollect) return;
    let active = true;
    apiFetch<{ items: Collector[] }>("/api/v1/payments/collectors")
      .then(({ data }) => { if (active) setPeople(data.items); }, () => { if (active) setProblem("The staff list could not be loaded."); });
    return () => { active = false; };
  }, [apiFetch, demo, mayCollect]);

  const settled = useCallback((amount: number) => {
    setPaid((current) => Math.min(invoice.totalMinor, current + amount));
    setLooking(false);
  }, [invoice.totalMinor]);

  const makeLink = useCallback(async () => {
    setLinkProblem(null);
    try {
      const data: PaymentLink = demo
        ? { id: "demo-link", memberId: student.id, invoiceId: invoice.id, url: "https://rzp.io/rzp/example", amountMinor: invoice.totalMinor - paid, currency: invoice.currency,
          status: "created", expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), paymentId: null, createdAt: new Date().toISOString() }
        : (await apiFetch<PaymentLink>(`/api/v1/invoices/${encodeURIComponent(invoice.id)}/payment-link`, { method: "POST", body: {} })).data;
      setLink(data);
      setLooking(!demo);
    } catch (error) {
      setLinkProblem({
        text: error instanceof ApiProblemError ? error.message : "The payment link could not be made. Try again.",
        off: error instanceof ApiProblemError && Boolean(error.problem.type?.includes("online-payments-off")),
      });
    }
  }, [apiFetch, demo, invoice, paid, student.id]);

  const asked = useRef<number | null>(null);
  // One link for what is left, made when the code is first shown and again after a part payment.
  useEffect(() => {
    if (way !== "online" || complete || !mayCollect || asked.current === due) return;
    asked.current = due;
    void Promise.resolve().then(() => { setLink(null); return makeLink(); });
  }, [way, complete, mayCollect, due, makeLink]);

  // Razorpay tells Forge the moment it is paid; this only reads that answer, and stops after a few minutes.
  const openLink = way === "online" && looking && link && !complete ? link.id : null;
  useEffect(() => {
    if (!openLink) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > LOOK_FOR_MS) return setLooking(false);
      if (document.visibilityState !== "visible") return;
      apiFetch<{ items: PaymentLink[] }>(`/api/v1/payment-links?invoiceId=${encodeURIComponent(invoice.id)}&limit=1`, { fresh: true })
        .then(({ data }) => {
          const now = data.items[0];
          if (now?.id === openLink && now.status === "paid") settled(now.amountMinor);
        }, () => undefined);
    }, LOOK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [apiFetch, invoice.id, openLink, settled]);

  // Paid in full: on to the next page.
  const next = useRef(onDone);
  useEffect(() => { next.current = onDone; }, [onDone]);
  useEffect(() => {
    if (!complete) return;
    const timer = window.setTimeout(() => next.current(), DONE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [complete]);

  /** Asks Razorpay itself, for when its message has not arrived. */
  const check = async () => {
    if (!link || demo) return;
    setChecking(true);
    setLinkProblem(null);
    try {
      const { data } = await apiFetch<PaymentLink>(`/api/v1/payment-links/${link.id}/check`, { method: "POST", body: {} });
      if (data.status === "paid") settled(data.amountMinor);
      else setLinkProblem({ text: "Razorpay has not received this payment yet.", off: false });
    } catch (error) {
      setLinkProblem({ text: error instanceof ApiProblemError ? error.message : "Could not check. Try again.", off: false });
    } finally {
      setChecking(false);
    }
  };

  const entered = rows.reduce((sum, row) => sum + toMinor(row.amount), 0);
  const change = (key: number, patch: Partial<Row>) => setRows((list) => list.map((row) => (row.key === key ? { ...row, ...patch, idempotencyKey: crypto.randomUUID() } : row)));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (rows.some((row) => toMinor(row.amount) <= 0)) return setProblem("Enter an amount in every line, or remove the empty one.");
    if (entered > due) return setProblem(`That is more than the ${money(due)} left to pay.`);
    if (!takenBy) return setProblem("Choose who took the money.");
    setSaving(true);
    let saved = 0;
    try {
      // One payment record for each way the student paid.
      for (const row of rows) {
        const amountMinor = toMinor(row.amount);
        if (demo) {
          const result = recordPayment({ memberId: student.id, amountMinor, method: row.method, externalReference: row.reference.trim() || null, receivedByUserId: takenBy });
          if (!result.ok) throw new Error(result.error ?? "The payment could not be saved.");
        } else {
          await apiFetch("/api/v1/payments", {
            method: "POST", idempotencyKey: row.idempotencyKey,
            body: {
              memberId: student.id, amountMinor, currency: invoice.currency, method: row.method, receivedByUserId: takenBy,
              externalReference: row.reference.trim() || null, note: null, allocations: [{ invoiceId: invoice.id, amountMinor }],
            },
          });
        }
        saved += amountMinor;
        setRows((list) => list.filter((item) => item.key !== row.key));
      }
    } catch (error) {
      setProblem(`${error instanceof Error ? error.message : "The payment could not be saved."}${saved ? ` ${money(saved)} was saved.` : ""}`);
    } finally {
      if (saved) {
        settled(saved);
        setRows((list) => (list.length || due - saved <= 0 ? list : [newRow(due - saved)]));
      }
      setSaving(false);
    }
  };

  const tab = (key: "online" | "desk", label: string) => (
    <button type="button" aria-pressed={way === key} onClick={() => setWay(key)}
      className={`min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold ${way === key ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border border-[var(--color-border)] text-[var(--color-text-secondary)]"}`}>
      {label}
    </button>
  );

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onDone(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content onPointerDownOutside={(e) => e.preventDefault()}
          className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[94vw] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-4 overflow-y-auto rounded-2xl border border-[var(--color-border)] glass-popover p-5 shadow-2xl">
          <div>
            <Dialog.Title className="font-display text-lg font-semibold">{complete ? "Payment received" : `Take payment: ${money(due)}`}</Dialog.Title>
            <Dialog.Description className={`mt-1 ${mutedClass}`}>
              {student.name} is added with ID <strong className="text-[var(--color-text-primary)]">{student.memberCode}</strong>. Invoice {invoice.number}
              {paid && !complete ? `, ${money(paid)} paid so far.` : "."}
            </Dialog.Description>
          </div>
          {login ? <p className="rounded-lg border border-[var(--color-border)] p-2.5 text-xs">App login created: <strong>{login.email}</strong>, password is the mobile number without the country code.</p> : null}
          {loginNote ? <p className="rounded-lg bg-[var(--color-warning)]/15 p-2.5 text-xs">{loginNote}</p> : null}

          {complete ? (
            <div role="status" className="flex flex-col items-center gap-2 py-4 text-[var(--color-success-text)]">
              <CheckCircle2 className="size-12" aria-hidden="true" />
              <p className="text-sm font-semibold">{money(invoice.totalMinor)} paid</p>
            </div>
          ) : !mayCollect ? (
            <p className={mutedClass}>Your role can&apos;t take payments. Ask someone at the front desk.</p>
          ) : (
            <>
              <div className="flex gap-2">{tab("online", "QR or payment link")}{tab("desk", "Enter manually")}</div>

              {way === "online" ? (
                <div className="space-y-3 text-center">
                  {link?.url ? (
                    <>
                      <QrCode text={link.url} />
                      <p className="text-sm">Scan with the student&apos;s phone to pay <strong>{money(link.amountMinor)}</strong>.</p>
                      <ShareLink url={link.url} phone={student.phone} label="Payment link" message={`Please pay ${money(link.amountMinor)} for invoice ${invoice.number}:`} />
                      <p className={mutedClass} role="status">{looking ? "Waiting for the payment…" : demo ? "Demo: no money moves." : "Press Check payment once they have paid."}</p>
                      <Button type="button" size="sm" variant="secondary" loading={checking} onClick={() => void check()}>Check payment</Button>
                    </>
                  ) : linkProblem ? null : <p className={mutedClass}>Making the payment link…</p>}
                  {linkProblem ? (
                    <Notice tone="error">
                      {linkProblem.text} {linkProblem.off ? <Link href="/settings/integrations" className="font-semibold underline">Open settings</Link> : null}
                    </Notice>
                  ) : null}
                </div>
              ) : (
                <form onSubmit={save} noValidate className="space-y-3">
                  {rows.map((row, index) => (
                    <fieldset key={row.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                      <legend className="sr-only">Payment {index + 1}</legend>
                      <label><span className={labelClass}>Paid by</span>
                        <select value={row.method} onChange={(e) => change(row.key, { method: e.target.value as DeskPaymentMethod })} className={inputClass}>
                          {DESK_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
                        </select>
                      </label>
                      <label><span className={labelClass}>Amount</span>
                        <MoneyInput
                          value={row.amount}
                          symbol={invoice.currency === "INR" ? "₹" : ""}
                          onValueChange={(amount) => change(row.key, { amount })}
                          className={inputClass}
                        />
                      </label>
                      <button type="button" aria-label={`Remove payment ${index + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
                        className="flex size-11 items-center justify-center rounded-lg border border-[var(--color-border)] disabled:opacity-40">
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                      {row.method !== "cash" ? (
                        <label className="col-span-3"><span className={labelClass}>Reference (optional)</span>
                          <input maxLength={128} value={row.reference} onChange={(e) => change(row.key, { reference: e.target.value })} placeholder="UTR or slip number" className={inputClass} />
                        </label>
                      ) : null}
                    </fieldset>
                  ))}
                  <Button type="button" size="sm" variant="secondary" onClick={() => setRows([...rows, newRow(Math.max(0, due - entered))])}>
                    <Plus className="size-4" aria-hidden="true" /><span>Add another way</span>
                  </Button>
                  <label className="block"><span className={labelClass}>Taken by</span>
                    <select value={takenBy} onChange={(e) => setTakenBy(e.target.value)} className={inputClass}>
                      <option value="">Choose person</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <Notice tone="error">{problem}</Notice>
                  <Button type="submit" loading={saving} className="w-full">Save {money(entered)}</Button>
                </form>
              )}
            </>
          )}

          <div className="flex justify-end border-t border-[var(--color-border)] pt-3">
            <Button type="button" variant={complete ? "primary" : "ghost"} onClick={onDone}>{complete ? "Continue" : "Pay later"}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
