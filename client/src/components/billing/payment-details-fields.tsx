"use client";

import React, { useEffect, useState } from "react";
import { isDemoMode } from "@/lib/data/mode";
import { useSession } from "@/lib/auth/session-context";
import { DESK_PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type DeskPaymentMethod } from "@/lib/payments";
import { cn } from "@/lib/utils";
import { DEMO_COLLECTORS } from "@/demo/collectors";

/** What staff must say about money taken at the desk. Method and person start empty so neither is ever a guess. */
export interface PaymentDetails {
  method: DeskPaymentMethod | "";
  receivedByUserId: string;
  receivedByName: string;
  externalReference: string;
  note: string;
}

export const EMPTY_PAYMENT_DETAILS: PaymentDetails = { method: "", receivedByUserId: "", receivedByName: "", externalReference: "", note: "" };

/** The part of the `POST /payments` body that these fields fill in. */
export const paymentDetailsBody = (d: PaymentDetails) => ({
  method: d.method, receivedByUserId: d.receivedByUserId, externalReference: d.externalReference.trim() || null, note: d.note.trim() || null,
});

interface Collector { id: string; name: string }

const field = "field field-sm w-full min-w-0";

export function PaymentDetailsFields({ idPrefix, value, onChange, noteClassName }: {
  idPrefix: string;
  value: PaymentDetails;
  onChange: (next: PaymentDetails) => void;
  noteClassName?: string;
}) {
  const { user, apiFetch } = useSession();
  const demo = isDemoMode();
  const [people, setPeople] = useState<Collector[] | null>(demo ? DEMO_COLLECTORS : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (demo) return;
    let active = true;
    apiFetch<{ items: Collector[] }>("/api/v1/payments/collectors")
      .then(({ data }) => { if (active) setPeople(data.items); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [apiFetch, demo]);

  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-method`} className="mb-1 block text-xs font-medium">Paid by</label>
        <select id={`${idPrefix}-method`} required value={value.method} className={field}
          onChange={(e) => onChange({ ...value, method: e.target.value as PaymentDetails["method"] })}>
          <option value="" disabled>Choose method</option>
          {DESK_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-by`} className="mb-1 block text-xs font-medium">Taken by</label>
        <select id={`${idPrefix}-by`} required value={value.receivedByUserId} disabled={!people} className={field}
          onChange={(e) => onChange({ ...value, receivedByUserId: e.target.value, receivedByName: people?.find((p) => p.id === e.target.value)?.name ?? "" })}>
          <option value="" disabled>{failed ? "Could not load staff" : people ? "Choose person" : "Loading…"}</option>
          {people?.map((p) => <option key={p.id} value={p.id}>{p.id === user?.id ? `${p.name} (you)` : p.name}</option>)}
        </select>
        {failed ? <p role="alert" className="mt-1 text-xs text-[var(--color-danger-text)]">Reload the page to try again.</p> : null}
      </div>
      <div>
        <label htmlFor={`${idPrefix}-ref`} className="mb-1 block text-xs font-medium">Reference <span className="font-normal text-[var(--color-text-secondary)]">(optional)</span></label>
        <input id={`${idPrefix}-ref`} maxLength={128} value={value.externalReference} placeholder="UTR or slip number" className={field}
          onChange={(e) => onChange({ ...value, externalReference: e.target.value })} />
      </div>
      <div className={cn(noteClassName)}>
        <label htmlFor={`${idPrefix}-note`} className="mb-1 block text-xs font-medium">Note <span className="font-normal text-[var(--color-text-secondary)]">(optional)</span></label>
        <input id={`${idPrefix}-note`} maxLength={500} value={value.note} placeholder="Anything worth remembering" className={field}
          onChange={(e) => onChange({ ...value, note: e.target.value })} />
      </div>
    </>
  );
}
