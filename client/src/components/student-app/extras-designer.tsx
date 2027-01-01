"use client";

import Link from "next/link";
import React from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { ACADEMY_GROUP, CHAT_MEDIA, groupRules, UPI_ID, type AppExtras } from "@/lib/student-app/config";
import { Field, inputClass, labelClass } from "./fields";

type Part = { value: AppExtras; onChange: (value: AppExtras) => void };
const mutedClass = "text-sm text-[var(--color-text-secondary)]";

export function PayDesigner({ value, onChange }: Part) {
  const set = (patch: Partial<AppExtras["pay"]>) => onChange({ ...value, pay: { ...value.pay, ...patch } });
  const wrong = Boolean(value.pay.upiId) && !UPI_ID.test(value.pay.upiId!);
  return (
    <Card className="space-y-4">
      <CardTitle>Payments</CardTitle>
      <p className={mutedClass}>With a UPI ID, students get a button that opens their UPI app with the amount filled in. The money goes straight to that account. Record the payment in Payments &amp; Invoices when it arrives; the app can&apos;t see it by itself.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="pay-upi" label="Academy's UPI ID (optional)" hint={wrong ? "This doesn't look like a UPI ID. It should be like academy@okhdfcbank." : "Check it twice: students pay to this ID."}>
          <input id="pay-upi" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={100} pattern="[A-Za-z0-9._\-]{2,64}@[A-Za-z][A-Za-z0-9]{1,31}" title="A UPI ID looks like academy@okhdfcbank" placeholder="academy@okhdfcbank" aria-invalid={wrong} className={`${inputClass} aria-[invalid=true]:border-[var(--color-danger)]`} value={value.pay.upiId ?? ""} onChange={(e) => set({ upiId: e.target.value.trim() || null })} />
        </Field>
        <Field id="pay-payee" label="Account name (optional)" hint="Shown to students before they pay."><input id="pay-payee" maxLength={60} className={inputClass} value={value.pay.payee ?? ""} onChange={(e) => set({ payee: e.target.value || null })} /></Field>
        <Field id="pay-note" label="Note on the Payments screen (optional)" wide><textarea id="pay-note" rows={2} maxLength={300} placeholder="Send a screenshot to the front desk after paying." className={`${inputClass} py-2`} value={value.pay.note ?? ""} onChange={(e) => set({ note: e.target.value || null })} /></Field>
      </div>
    </Card>
  );
}

const MEDIA_RULES = [{ key: "pictures", label: "Photos" }, { key: "videos", label: "Videos" }] as const;

/** Photo and video rules, one group at a time. A group that matches "all groups" is not stored. */
function GroupMediaRules({ chat, batches, onChange }: { chat: AppExtras["chat"]; batches: { id: string; name: string }[]; onChange: (groups: AppExtras["chat"]["groups"]) => void }) {
  const groups = [...(chat.academyGroup ? [{ id: ACADEMY_GROUP, name: "Whole academy" }] : []), ...batches];
  const toggle = (id: string, key: "pictures" | "videos", on: boolean) => {
    const current = groupRules(chat, id);
    const rule = { pictures: current.pictures, videos: current.videos, [key]: on };
    // Rules for batches that have ended are dropped here.
    const next = Object.fromEntries(Object.entries(chat.groups).filter(([group]) => group !== id && (group === ACADEMY_GROUP || batches.some((b) => b.id === group))));
    if (rule.pictures !== chat.students.pictures || rule.videos !== chat.students.videos) next[id] = rule;
    onChange(next);
  };
  if (!groups.length) return null;
  return (
    <fieldset>
      <legend className={labelClass}>Photos and videos from students, group by group</legend>
      <ul className="divide-y divide-[var(--color-border)]">
        {groups.map((group) => {
          const rules = groupRules(chat, group.id);
          return (
            <li key={group.id} className="flex flex-wrap items-center gap-x-6 py-1 text-sm">
              <span className="min-w-40 flex-1 break-words">{group.name}{chat.groups[group.id] ? <span className="ml-2 text-xs text-[var(--color-text-secondary)]">own rule</span> : null}</span>
              {MEDIA_RULES.map(({ key, label }) => (
                <label key={key} className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="size-5 shrink-0" aria-label={`${label} in ${group.name}`} checked={rules[key]} onChange={(e) => toggle(group.id, key, e.target.checked)} />{label}
                </label>
              ))}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function ChatDesigner({ value, onChange, menuVisible, onMenuVisible, batches }: Part & { menuVisible: boolean; onMenuVisible: (visible: boolean) => void; batches: { id: string; name: string }[] }) {
  const { chat } = value;
  const set = (patch: Partial<AppExtras["chat"]>) => onChange({ ...value, chat: { ...chat, ...patch } });
  return (
    <Card className="space-y-4">
      <CardTitle>Group chat</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">Read and write in the groups on the <Link href="/chat" className="font-semibold underline">Group Chat</Link> page. A change to these rules reaches open chats at once. The phone preview shows example messages.</p>
      <label className="flex min-h-11 items-start gap-3 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={menuVisible} onChange={(e) => onMenuVisible(e.target.checked)} />
        <span>Show Group chat in the side menu<span className="block text-xs font-normal text-[var(--color-text-secondary)]">Students see the groups they are in.</span></span>
      </label>
      <label className="flex min-h-11 items-start gap-3 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={chat.academyGroup} onChange={(e) => set({ academyGroup: e.target.checked })} />
        <span>A group for the whole academy<span className="block text-xs font-normal text-[var(--color-text-secondary)]">Every batch also has its own group.</span></span>
      </label>
      <fieldset>
        <legend className={labelClass}>Students may send, in all groups unless changed below</legend>
        <div className="grid gap-x-6 sm:grid-cols-2">
          {CHAT_MEDIA.map(({ key, label }) => (
            <label key={key} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="size-5 shrink-0" checked={chat.students[key]} onChange={(e) => set({ students: { ...chat.students, [key]: e.target.checked } })} />{label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Staff can always send everything. With all of them off, only staff can write. Only Super admins and Branch admins can change these rules.</p>
      </fieldset>
      <GroupMediaRules chat={chat} batches={batches} onChange={(groups) => set({ groups })} />
    </Card>
  );
}

export function LeaveNoteDesigner({ value, onChange }: Part) {
  return (
    <Card className="space-y-3">
      <CardTitle>Leave form</CardTitle>
      <Field id="leave-note" label="Line above the form (optional)"><input id="leave-note" maxLength={300} placeholder="Please ask at least two days before." className={inputClass} value={value.leave.note ?? ""} onChange={(e) => onChange({ ...value, leave: { note: e.target.value || null } })} /></Field>
    </Card>
  );
}
