"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Field, inputClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonLines } from "@/components/ui/skeleton";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import type { AdminCoupon, AdminCourse, CouponInput, CoursesApi } from "@/lib/courses/admin-api";
import { cleanCode, COUPON_CODE } from "@/lib/courses/shared";
import { formatMoneyMinor } from "@/lib/format";
import { fromField, toField } from "@/lib/student-app/time";
import { fromMinor, toMinor } from "./course-editor";

type Run = (task: () => Promise<string | null>) => Promise<void>;

function couponState(c: AdminCoupon, now: number): { tone: ForgeStatusTone; label: string } {
  if (!c.active) return { tone: "neutral", label: "Off" };
  if (c.endsAt && Date.parse(c.endsAt) <= now) return { tone: "neutral", label: "Expired" };
  if (c.maxUses !== null && c.uses >= c.maxUses) return { tone: "neutral", label: "Used up" };
  return Date.parse(c.startsAt) > now ? { tone: "scheduled", label: "Starts later" } : { tone: "active", label: "Working" };
}

export function Coupons({ api, courses, currency, zone, busy, run, onError }: {
  api: CoursesApi; courses: AdminCourse[]; currency: string; zone: string; busy: boolean; run: Run; onError: (message: string) => void;
}) {
  const [coupons, setCoupons] = useState<AdminCoupon[] | null>(null);
  const [draft, setDraft] = useState<{ existing: AdminCoupon | null } | null>(null);
  const [now] = useState(() => Date.now());
  const load = useCallback(() => api.coupons().then(setCoupons, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the coupons.")), [api, onError]);
  useEffect(() => { void load(); }, [load]);
  const courseName = (id: string | null) => (id ? courses.find((c) => c.id === id)?.title ?? "One course" : "All courses");
  const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

  if (draft) {
    return (
      <CouponForm existing={draft.existing} courses={courses} currency={currency} zone={zone} busy={busy} onError={onError} onCancel={() => setDraft(null)}
        onSave={(input) => void run(async () => {
          await api.saveCoupon(input, draft.existing ?? undefined);
          setDraft(null);
          await load();
          return `Coupon ${input.code} saved.`;
        })} />
    );
  }
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>Coupons</CardTitle>
        <Button type="button" onClick={() => setDraft({ existing: null })}><Plus className="size-4" aria-hidden="true" />New coupon</Button>
      </div>
      {!coupons ? <SkeletonLines label="coupons" lines={3} /> : !coupons.length ? (
        <EmptyState
          title="No coupons yet"
          description="A coupon takes a percentage or an amount off the price. Each student can use it once."
        />
      ) : (
        <ul className="divide-y divide-[var(--color-border)]">
          {coupons.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <div className="min-w-48 flex-1">
                <p className="font-mono text-sm font-semibold">{c.code}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  {c.percentOff ? `${c.percentOff}% off` : `${formatMoneyMinor(c.amountOffMinor ?? 0, currency)} off`} · {courseName(c.courseId)} · used {c.uses}{c.maxUses !== null ? ` of ${c.maxUses}` : ""}{c.endsAt ? ` · until ${day(c.endsAt)}` : ""}
                </p>
              </div>
              <StatusBadge {...couponState(c, now)} />
              <span className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { await api.saveCoupon({ active: !c.active }, c); await load(); return `Coupon ${c.code} is ${c.active ? "off" : "on"}.`; })}>{c.active ? "Turn off" : "Turn on"}</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${c.code}`} disabled={busy} onClick={() => setDraft({ existing: c })}><Pencil className="size-4" aria-hidden="true" /></Button>
                {c.uses ? null : <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${c.code}`} disabled={busy} onClick={() => void run(async () => { await api.removeCoupon(c.id); await load(); return `Coupon ${c.code} deleted.`; })}><Trash2 className="size-4" aria-hidden="true" /></Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CouponForm({ existing, courses, currency, zone, busy, onSave, onCancel, onError }: {
  existing: AdminCoupon | null; courses: AdminCourse[]; currency: string; zone: string; busy: boolean; onSave: (input: CouponInput) => void; onCancel: () => void; onError: (message: string) => void;
}) {
  const [code, setCode] = useState(existing?.code ?? "");
  const [kind, setKind] = useState<"percent" | "amount">(existing?.amountOffMinor ? "amount" : "percent");
  const [off, setOff] = useState(existing ? (existing.percentOff ? String(existing.percentOff) : fromMinor(existing.amountOffMinor ?? 0)) : "");
  const [courseId, setCourseId] = useState(existing?.courseId ?? "");
  const [startsAt, setStartsAt] = useState(() => existing?.startsAt ?? new Date().toISOString());
  const [endsAt, setEndsAt] = useState(existing?.endsAt ?? null);
  const [maxUses, setMaxUses] = useState(existing?.maxUses ? String(existing.maxUses) : "");
  return (
    <Card className="space-y-4">
      <CardTitle>{existing ? "Edit coupon" : "New coupon"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        const percentOff = kind === "percent" ? Number(off) : null;
        const amountOffMinor = kind === "amount" ? toMinor(off) : null;
        if (!COUPON_CODE.test(cleanCode(code))) return onError("Use 3 to 24 letters, numbers, dashes or underscores for the code.");
        if (percentOff !== null ? !Number.isInteger(percentOff) || percentOff < 1 || percentOff > 100 : !amountOffMinor) return onError(kind === "percent" ? "Enter a percentage from 1 to 100." : "Enter the amount to take off.");
        onSave({ code: cleanCode(code), courseId: courseId || null, percentOff, amountOffMinor, startsAt, endsAt, maxUses: maxUses ? Number(maxUses) : null, active: existing?.active ?? true });
      }}>
        <Field id="coupon-code" label="Code" hint="What the student types. Capital or small letters both work."><input id="coupon-code" required maxLength={40} autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className={`${inputClass} font-mono`} /></Field>
        <Field id="coupon-course" label="Works for">
          <select id="coupon-course" className={inputClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All courses</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Field id="coupon-kind" label="Discount">
          <select id="coupon-kind" className={inputClass} value={kind} onChange={(e) => { setKind(e.target.value as "percent" | "amount"); setOff(""); }}>
            <option value="percent">Percentage</option><option value="amount">Fixed amount</option>
          </select>
        </Field>
        <Field id="coupon-off" label={kind === "percent" ? "Percent off" : `Amount off (${currency})`}><input id="coupon-off" required inputMode="decimal" value={off} onChange={(e) => setOff(e.target.value)} className={inputClass} /></Field>
        <Field id="coupon-start" label="Starts"><input id="coupon-start" type="datetime-local" required value={toField(startsAt, zone)} onChange={(e) => { if (e.target.value) setStartsAt(fromField(e.target.value, zone)); }} className={inputClass} /></Field>
        <Field id="coupon-end" label="Ends (optional)"><input id="coupon-end" type="datetime-local" value={toField(endsAt, zone)} onChange={(e) => setEndsAt(e.target.value ? fromField(e.target.value, zone) : null)} className={inputClass} /></Field>
        <Field id="coupon-max" label="Number of uses (optional)" hint="Each student can use it once."><WholeNumberInput id="coupon-max" value={maxUses} onValueChange={setMaxUses} className={inputClass} /></Field>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={busy}>Save coupon</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
