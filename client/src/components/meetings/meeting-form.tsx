"use client";

import React, { useState } from "react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Field, hintClass, inputClass, labelClass, type FieldContext } from "@/components/student-app/fields";
import { Pill, targetLabel } from "@/components/student-app/targets-field";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { StudentNames } from "@/lib/student-app/admin-api";
import { fromField, toField } from "@/lib/student-app/time";
import type { AdminMeeting, MeetingInput, StaffChoice } from "@/lib/meetings/admin-api";
import { MEETING_ACCESS, MEETING_FORMATS, MEETING_QUALITY, REMIND_CHOICES } from "@/lib/meetings/types";

export type MeetingDraft = MeetingInput & { repeatWeeks: number; notify: boolean };

export function newMeeting(now: number): MeetingDraft {
  const start = Math.ceil((now + 10 * 60_000) / (30 * 60_000)) * 30 * 60_000;
  return {
    title: "", details: null, format: "class", access: "invited", targets: [], hostId: null, staffIds: [], quality: "standard",
    startsAt: new Date(start).toISOString(), endsAt: new Date(start + 3_600_000).toISOString(), remindMinutes: 15, repeatWeeks: 1, notify: true,
  };
}
const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 180, 240];
const lengthText = (minutes: number) => (minutes < 60 ? `${minutes} minutes` : minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} hour${minutes === 60 ? "" : "s"}`);
const remindText = (minutes: number) => (minutes === 0 ? "No reminder" : minutes === 1440 ? "1 day before" : `${lengthText(minutes)} before`);

/** Radio buttons with a line of explanation each. */
function Choices<T extends string>({ name, legend, value, options, onChange }: { name: string; legend: string; value: T; options: readonly { key: T; label: string; hint: string }[]; onChange: (value: T) => void }) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className={labelClass}>{legend}</legend>
      <div className={`grid gap-2 ${options.length > 2 ? "md:grid-cols-3" : "sm:grid-cols-2"}`}>
        {options.map((option) => (
          <label key={option.key} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${value === option.key ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]" : "border-[var(--color-border)]"}`}>
            <input type="radio" name={name} className="mt-0.5 size-5 shrink-0" checked={value === option.key} onChange={() => onChange(option.key)} />
            <span><b className="block text-sm">{option.label}</b><span className="text-xs text-[var(--color-text-secondary)]">{option.hint}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Batches, styles and students, added one by one. */
export function Guests({ id, value, onChange, context, students, onStudent }: {
  id: string; value: string[]; onChange: (value: string[]) => void; context: FieldContext; students: StudentNames; onStudent: (id: string, name: string) => void;
}) {
  const add = (target: string) => { if (target && !value.includes(target)) onChange([...value, target]); };
  return (
    <fieldset className="space-y-3 sm:col-span-2">
      <legend className={labelClass}>Invite</legend>
      {value.length ? <ul className="flex flex-wrap gap-2">{value.map((t) => <Pill key={t} label={targetLabel(t, context, students)} onRemove={() => onChange(value.filter((v) => v !== t))} />)}</ul> : null}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <MemberCombobox id={`${id}-student`} label="Add a student" placeholder="Name, code or phone" value="" onChange={(memberId, option) => {
          if (!memberId) return;
          onStudent(memberId, option ? `${option.displayName}${option.memberCode ? ` (${option.memberCode})` : ""}` : "Student");
          add(`student:${memberId}`);
        }} />
        <div>
          <label htmlFor={`${id}-group`} className={labelClass}>Or a whole batch or style</label>
          <select id={`${id}-group`} className={inputClass} value="" onChange={(e) => add(e.target.value)}>
            <option value="">Choose…</option>
            {context.batches.length ? <optgroup label="Batches">{context.batches.map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}</optgroup> : null}
            {context.styles.length ? <optgroup label="Dance styles">{context.styles.map((s) => <option key={s.id} value={`style:${s.id}`}>{s.name}</option>)}</optgroup> : null}
          </select>
        </div>
      </div>
      <p className={hintClass}>They get an invitation now, a reminder before it starts and an alert when it begins. A student who joins an invited batch later is invited too.</p>
    </fieldset>
  );
}

export function MeetingForm({ existing, initial, people, me, context, students, onStudent, busy, saver, onSave, onCancel }: {
  existing: AdminMeeting | null; initial: MeetingDraft; people: StaffChoice[]; me: string | null; context: FieldContext; students: StudentNames; onStudent: (id: string, name: string) => void;
  busy: boolean; saver: boolean; onSave: (input: MeetingDraft) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<MeetingDraft>) => setDraft((held) => ({ ...held, ...patch }));
  const minutes = Math.round((Date.parse(draft.endsAt) - Date.parse(draft.startsAt)) / 60_000);
  const hostId = draft.hostId ?? me ?? "";
  const quality = MEETING_QUALITY.find((q) => q.key === draft.quality)!;
  const start = (value: string) => {
    if (!value) return;
    const startsAt = fromField(value, context.zone);
    set({ startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * 60_000).toISOString() });
  };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!existing && draft.access === "invited" && !draft.targets.length) { setProblem("Invite at least one student, batch or style, or open it to every student."); return; }
    setProblem(null);
    onSave({ ...draft, hostId: hostId || null });
  };
  return (
    <Card>
      <form className="space-y-5" onSubmit={save}>
        <CardTitle>{existing ? "Change live class" : "New live class"}</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="live-title" label="Title" wide><input id="live-title" className={inputClass} required maxLength={120} placeholder="For example: Kathak footwork" value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Choices name="live-format" legend="Kind" value={draft.format} options={MEETING_FORMATS} onChange={(format) => set({ format })} />
          <Field id="live-start" label="Starts"><input id="live-start" type="datetime-local" className={inputClass} required disabled={existing?.status === "live"} value={toField(draft.startsAt, context.zone)} onChange={(e) => start(e.target.value)} /></Field>
          <Field id="live-length" label="Length">
            <select id="live-length" className={inputClass} value={minutes} onChange={(e) => set({ endsAt: new Date(Date.parse(draft.startsAt) + Number(e.target.value) * 60_000).toISOString() })}>
              {[...new Set([...LENGTHS, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{lengthText(m)}</option>)}
            </select>
          </Field>
          {existing ? null : (
            <Field id="live-repeat" label="Repeat">
              <select id="live-repeat" className={inputClass} value={draft.repeatWeeks} onChange={(e) => set({ repeatWeeks: Number(e.target.value) })}>
                <option value={1}>Just once</option>
                {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>Every week, {n} times</option>)}
              </select>
            </Field>
          )}
          <Field id="live-remind" label="Reminder">
            <select id="live-remind" className={inputClass} value={draft.remindMinutes} onChange={(e) => set({ remindMinutes: Number(e.target.value) })}>{REMIND_CHOICES.map((m) => <option key={m} value={m}>{remindText(m)}</option>)}</select>
          </Field>
          <Choices name="live-access" legend="Who can come in" value={draft.access} options={MEETING_ACCESS} onChange={(access) => set({ access, ...(access === "everyone" ? {} : { targets: draft.targets.filter((t) => t !== "all") }) })} />
          {draft.access === "invited" ? <Guests id="live-guests" value={draft.targets.filter((t) => t !== "all")} onChange={(targets) => set({ targets })} context={context} students={students} onStudent={onStudent} /> : null}
          <Field id="live-host" label="Host">
            <select id="live-host" className={inputClass} value={hostId} onChange={(e) => set({ hostId: e.target.value, staffIds: draft.staffIds.filter((s) => s !== e.target.value) })}>
              {people.some((p) => p.id === hostId) ? null : <option value={hostId}>{existing?.hostName ?? "Me"}</option>}
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <div>
            <label htmlFor="live-cohost" className={labelClass}>Co-hosts (optional)</label>
            <select id="live-cohost" className={inputClass} value="" onChange={(e) => { if (e.target.value) set({ staffIds: [...draft.staffIds, e.target.value] }); }}>
              <option value="">Add someone…</option>
              {people.filter((p) => p.id !== hostId && !draft.staffIds.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {draft.staffIds.length ? <ul className="mt-2 flex flex-wrap gap-2">{draft.staffIds.map((s) => <Pill key={s} label={people.find((p) => p.id === s)?.name ?? "Staff"} onRemove={() => set({ staffIds: draft.staffIds.filter((v) => v !== s) })} />)}</ul> : null}
          </div>
          <Field id="live-quality" label="Video quality" wide hint={`Each person watching uses about ${saver ? quality.saverGb : quality.gb} GB an hour of the free 1,000 GB a month. Weak connections get a smaller picture by themselves, and a direct one to one call uses nothing.`}>
            <select id="live-quality" className={inputClass} value={draft.quality} onChange={(e) => set({ quality: e.target.value as MeetingDraft["quality"] })}>{MEETING_QUALITY.map((q) => <option key={q.key} value={q.key}>{q.label}</option>)}</select>
          </Field>
          <Field id="live-details" label="Note for the students (optional)" wide><textarea id="live-details" className={`${inputClass} py-2`} rows={2} maxLength={1000} value={draft.details ?? ""} onChange={(e) => set({ details: e.target.value || null })} /></Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={draft.notify} onChange={(e) => set({ notify: e.target.checked })} />{existing ? "Tell students about a new time or invitation" : "Send the invitation now"}</label>
        {problem ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{problem}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>{existing ? "Save" : "Schedule"}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
