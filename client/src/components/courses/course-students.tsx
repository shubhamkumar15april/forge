"use client";

import React, { useCallback, useEffect, useState } from "react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Field, inputClass, labelClass } from "@/components/student-app/fields";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonLines } from "@/components/ui/skeleton";
import type { AdminCourse, CoursesApi, CourseStudent } from "@/lib/courses/admin-api";
import { formatMoneyMinor } from "@/lib/format";

/** Who has the course, and giving it to someone who pays at the desk or gets it free. */
export function CourseStudents({ api, course, zone, busy, run, onError, onChange }: {
  api: CoursesApi; course: AdminCourse; zone: string; busy: boolean; run: (task: () => Promise<string | null>) => Promise<void>; onError: (message: string) => void; onChange: () => Promise<unknown>;
}) {
  const [students, setStudents] = useState<CourseStudent[] | null>(null);
  const [chosen, setChosen] = useState({ id: "", name: "" });
  const [how, setHow] = useState<"free" | "invoice">(course.priceMinor ? "invoice" : "free");
  const [coupon, setCoupon] = useState("");
  const [removing, setRemoving] = useState<CourseStudent | null>(null);
  const [now] = useState(() => Date.now());
  const load = useCallback(() => api.students(course.id).then(setStudents, (problem: unknown) => onError(problem instanceof Error ? problem.message : "Could not load the students.")), [api, course.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
  const paid = (s: CourseStudent) => {
    if (!s.amountMinor) return "Free";
    const amount = formatMoneyMinor(s.amountMinor, s.currency ?? course.currency);
    return `${s.source === "desk" ? `Invoice of ${amount}` : `Paid ${amount}`}${s.couponCode ? ` with ${s.couponCode}` : ""}`;
  };
  return (
    <>
      <Card className="space-y-4">
        <CardTitle>Give this course to a student</CardTitle>
        <form className="grid items-end gap-4 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          if (!chosen.id) return onError("Choose a student first.");
          void run(async () => {
            const result = await api.give(course.id, { memberId: chosen.id, how, couponCode: how === "invoice" ? coupon.trim() || null : null, ...(api.demo ? { name: chosen.name } : {}) });
            const name = chosen.name;
            setChosen({ id: "", name: "" });
            setCoupon("");
            await Promise.all([load(), onChange()]);
            return `${name} can watch it now.${result.invoiceNumber ? ` Invoice ${result.invoiceNumber} for ${formatMoneyMinor(result.amountMinor, course.currency)} is due in 7 days.` : ""}`;
          });
        }}>
          <MemberCombobox id="course-student" label="Student" placeholder="Name, code or phone" value={chosen.id} onChange={(id, option) => setChosen({ id, name: option?.displayName ?? "The student" })} />
          {course.priceMinor ? (
            <fieldset>
              <legend className={labelClass}>Payment</legend>
              <div className="flex flex-wrap gap-x-6 text-sm">
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="course-how" className="size-5" checked={how === "invoice"} onChange={() => setHow("invoice")} />Make an invoice</label>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="course-how" className="size-5" checked={how === "free"} onChange={() => setHow("free")} />Free</label>
              </div>
            </fieldset>
          ) : null}
          {how === "invoice" ? <Field id="course-coupon" label="Coupon (optional)"><input id="course-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} className={`${inputClass} font-mono`} /></Field> : null}
          <div><Button type="submit" loading={busy} disabled={!chosen.id}>Give course</Button></div>
        </form>
      </Card>
      <Card className="space-y-3">
        <CardTitle>Students with this course</CardTitle>
        {!students ? <SkeletonLines label="course students" lines={3} /> : !students.length ? (
          <EmptyState title="No students enrolled yet" description="Use the form above to grant this course to a student." />
        ) : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {students.map((s) => (
              <li key={s.memberId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <span className="flex min-w-48 flex-1 items-center gap-2.5">
                  <Avatar name={s.name} />
                  <span>
                    <span className="font-semibold">{s.name}</span> <span className="text-xs text-[var(--color-text-secondary)]">{s.memberCode}</span>
                    <span className="block text-xs text-[var(--color-text-secondary)]">
                      {paid(s)} · since {day(s.startsAt)}{s.endsAt ? ` · ${Date.parse(s.endsAt) <= now ? "ended" : "until"} ${day(s.endsAt)}` : ""}
                    </span>
                  </span>
                </span>
                <span className="text-xs tabular-nums">{s.lessonsDone} of {course.lessonCount} lessons watched</span>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(s)}>Take away</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }} title="Take the course away" description={removing?.name ?? ""} confirmLabel="Take away"
        consequence="They can't watch it any more. Lessons saved on their phone are deleted the next time the app is online. Money is not returned: record a refund on the payment if you owe one."
        onConfirm={() => run(async () => {
          const name = removing!.name;
          await api.take(course.id, removing!.memberId);
          setRemoving(null);
          await Promise.all([load(), onChange()]);
          return `${name} no longer has this course.`;
        })} />
    </>
  );
}
