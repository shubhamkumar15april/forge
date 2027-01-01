"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import type { AdminLeave } from "@/lib/student-app/admin-api";
import { inputClass } from "./fields";

const STATE: Record<string, { tone: ForgeStatusTone; label: string }> = {
  pending: { tone: "warning", label: "Waiting" },
  approved: { tone: "active", label: "Approved" },
  declined: { tone: "danger", label: "Declined" },
};
const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

function Request({ item, busy, onAnswer }: { item: AdminLeave; busy: boolean; onAnswer: (item: AdminLeave, status: "approved" | "declined", staffNote: string | null) => void }) {
  const [open, setOpen] = useState(item.status === "pending");
  const [note, setNote] = useState(item.staffNote ?? "");
  const state = STATE[item.status] ?? STATE.pending!;
  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <p className="text-sm font-semibold">{item.memberName} <span className="text-xs font-normal text-[var(--color-text-secondary)]">{item.memberCode}</span></p>
          <p className="text-sm">{day(item.fromDate)}{item.toDate === item.fromDate ? "" : ` to ${day(item.toDate)}`}</p>
          <p className="text-sm text-[var(--color-text-secondary)] break-words">{item.reason}</p>
        </div>
        <StatusBadge tone={state.tone} label={state.label} />
        {open ? null : <Button type="button" size="sm" variant="ghost" aria-label={`Change the answer for ${item.memberName}`} onClick={() => setOpen(true)}>Change answer</Button>}
      </div>
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label={`Note to ${item.memberName} (optional)`} maxLength={300} placeholder="Note to the student (optional)" className={`${inputClass} min-w-48 flex-1`} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="button" size="sm" disabled={busy} onClick={() => onAnswer(item, "approved", note.trim() || null)}>Approve</Button>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onAnswer(item, "declined", note.trim() || null)}>Decline</Button>
        </div>
      ) : item.staffNote ? <p className="text-xs text-[var(--color-text-secondary)]">Your note: {item.staffNote}</p> : null}
    </li>
  );
}

export function LeaveList({ items, busy, onAnswer }: { items: AdminLeave[]; busy: boolean; onAnswer: (item: AdminLeave, status: "approved" | "declined", staffNote: string | null) => void }) {
  return (
    <Card className="space-y-2">
      <CardTitle>Leave requests</CardTitle>
      {items.length ? <ul className="divide-y divide-[var(--color-border)]">{items.map((item) => <Request key={`${item.id}-${item.version}`} item={item} busy={busy} onAnswer={onAnswer} />)}</ul>
        : <p className="text-sm text-[var(--color-text-secondary)]">No requests. Students ask for leave from the app, and you answer here.</p>}
    </Card>
  );
}
