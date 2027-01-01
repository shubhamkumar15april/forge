"use client";

import React, { useState } from "react";
import Link from "next/link";
import { CalendarPlus, MessagesSquare, Pencil, UserMinus } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useSession } from "@/lib/auth/session-context";
import { useDanceApi, type BatchDetail } from "@/lib/dance/dance-api";
import { errorText, feeText, mutedClass, schedule, dayText } from "./shared";

export interface BatchDetailsProps {
  batch: BatchDetail;
  canManage: boolean;
  canDesk: boolean;
  canChat: boolean;
  canBill: boolean;
  onEdit: () => void;
  onClose: () => void;
  /** The batch or its students changed. */
  onChanged: (message: string) => Promise<void>;
  onError: (message: string) => void;
}

export function BatchDetails({ batch, canManage, canDesk, canChat, canBill, onEdit, onClose, onChanged, onError }: BatchDetailsProps) {
  const api = useDanceApi();
  const { apiFetch } = useSession();
  const [studentId, setStudentId] = useState("");
  const [joinChat, setJoinChat] = useState(true);
  const [bill, setBill] = useState(true);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);

  const current = batch.students.filter((s) => !s.leftOn);
  const fee = batch.feeMinor != null && batch.feeDays ? feeText(batch.feeMinor, batch.feeDays, batch.feeCurrency ?? "INR") : null;
  const billable = canBill && !api.demo && fee !== null && Boolean(batch.feeVersionId);

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    try {
      await onChanged(await task());
    } catch (problem) {
      onError(errorText(problem));
    } finally {
      setBusy(false);
    }
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId) return;
    void run(async () => {
      await api.addStudent(batch.id, studentId, joinChat);
      const added = joinChat ? "Student added to the batch and its group chat." : "Student added to the batch.";
      setStudentId("");
      if (!billable || !bill) return added;
      try {
        const { data } = await apiFetch<{ invoice: { number: string } }>("/api/v1/enrollments", {
          method: "POST", idempotencyKey: crypto.randomUUID(),
          body: { memberId: studentId, member: null, planVersionId: batch.feeVersionId, startDate: new Date().toLocaleDateString("en-CA") },
        });
        return `${added} Invoice ${data.invoice.number} is ready in Payments & Invoices.`;
      } catch (problem) {
        return `${added} No invoice was made: ${errorText(problem)}`;
      }
    });
  };

  const facts: [string, string][] = [
    ["Timings", schedule(batch)],
    ["Dance style", batch.styleName],
    ["Level", batch.levelName ?? "All levels"],
    ["Age group", batch.ageGroup ?? "Any age"],
    [(batch.instructorIds?.length ?? 0) > 1 ? "Instructors" : "Instructor", batch.instructorName ?? "Not decided"],
    ["Studio", batch.room ?? "Not set"],
    ["Fee", fee ?? "No fee set"],
    ["Runs", batch.endsOn ? `${dayText(batch.startsOn)} to ${dayText(batch.endsOn)}` : `From ${dayText(batch.startsOn)}`],
  ];

  return (
    <Card className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <CardTitle>{batch.name}</CardTitle>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {facts.map(([term, value]) => (
          <React.Fragment key={term}>
            <dt className="text-[var(--color-text-secondary)]">{term}</dt>
            <dd className="font-medium">{value}</dd>
          </React.Fragment>
        ))}
      </dl>

      <div className="flex flex-wrap gap-2">
        {canManage && batch.status !== "archived" ? (
          <Button type="button" size="sm" variant="secondary" onClick={onEdit}><Pencil className="size-3.5" aria-hidden="true" /> Edit batch</Button>
        ) : null}
        {canChat && batch.status !== "archived" ? (
          <Link href={`/chat?group=${encodeURIComponent(batch.id)}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold underline">
            <MessagesSquare className="size-4" aria-hidden="true" /> Open group chat
          </Link>
        ) : null}
      </div>

      <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
        <p className="text-sm font-bold">Students ({current.length} of {batch.capacity})</p>
        {canDesk && batch.status !== "archived" ? (
          <form onSubmit={add}>
            <div className="flex items-end gap-2">
              <MemberCombobox label="Add student" value={studentId} onChange={(id) => setStudentId(id)} className="flex-1" />
              <Button type="submit" size="sm" disabled={!studentId} loading={busy}>Add</Button>
            </div>
            <label className="flex min-h-11 items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={joinChat} onChange={(e) => setJoinChat(e.target.checked)} />
              Also add to this batch&apos;s group chat
            </label>
            {billable ? (
              <label className="flex min-h-11 items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={bill} onChange={(e) => setBill(e.target.checked)} />
                Also create the fee invoice ({fee})
              </label>
            ) : null}
          </form>
        ) : null}
        {current.length ? (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {current.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/members/${s.id}`} className="hover:underline">
                  {s.firstName} {s.lastName} <span className={mutedClass}>{s.memberCode}</span>
                </Link>
                {canDesk ? (
                  <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${s.firstName} from batch`} disabled={busy}
                    onClick={() => void run(async () => { await api.removeStudent(batch.id, s.id); return "Student removed from the batch."; })}>
                    <UserMinus className="size-3.5" aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className={mutedClass}>No students yet.</p>}
      </div>

      {(canManage || canDesk) && batch.status !== "archived" ? (
        <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
          {canDesk && batch.status === "active" ? (
            <Button type="button" size="sm" variant="ghost" loading={busy}
              onClick={() => void run(async () => `${(await api.scheduleBatch(batch.id, 4)).sessionsCreated} new classes added for the next 4 weeks.`)}>
              <CalendarPlus className="size-3.5" aria-hidden="true" /> Schedule next 4 weeks
            </Button>
          ) : null}
          {canManage ? (
            <>
              <Button type="button" size="sm" variant="ghost" loading={busy} onClick={() => void run(async () => {
                const status = batch.status === "active" ? "paused" : "active";
                await api.updateBatch(batch.id, batch.version, { status });
                return status === "paused" ? "Batch paused. No new classes will be scheduled." : "Batch resumed.";
              })}>
                {batch.status === "active" ? "Pause batch" : "Resume batch"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setClosing(true)}>Close batch</Button>
            </>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog open={closing} onOpenChange={setClosing} title={`Close ${batch.name}?`} confirmLabel="Close batch" loading={busy}
        description="Use this when the batch has finished or was made by mistake."
        consequence="Its upcoming classes and group chat stop. Past attendance and payments are kept."
        onConfirm={() => run(async () => {
          await api.updateBatch(batch.id, batch.version, { status: "archived" });
          setClosing(false);
          return "Batch closed.";
        })} />
    </Card>
  );
}
