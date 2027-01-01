"use client";

import { PickOrType } from "@/components/ui/pick-or-type";
import React from "react";
import { Copy, Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import { WEEKDAYS } from "@/lib/dance/dance-api";
import type { AdminItem, ItemInput, StudentNames } from "@/lib/student-app/admin-api";
import { APP_SCREENS, isButtonTarget, isWebLink, type ItemKind, type PlanSection } from "@/lib/student-app/config";
import { fromField, toField } from "@/lib/student-app/time";
import { chosenStatus, EditorButtons } from "./content-editors";
import { BackgroundField, Field, hintClass, inputClass, labelClass, PictureField, VideoField, type FieldContext } from "./fields";
import { moved, MoveButtons } from "./home-designer";
import { TargetsField, targetsText } from "./targets-field";

interface KindText { add: string; edit: string; one: string; empty: string; title: string; body: string; from: string }
export const KIND_TEXT: Record<ItemKind, KindText> = {
  shoutout: { one: "Shout out", add: "New shout out", edit: "Edit shout out", empty: "No shout outs yet. Praise a student, or list a batch's top three.", title: "Title, for example Stars of December", body: "Message (optional)", from: "Show from" },
  practice: { one: "Practice plan", add: "New practice plan", edit: "Edit practice plan", empty: "No practice plans yet. Write one and give it to a student, a batch or a style.", title: "Plan name", body: "Note at the top (optional)", from: "Starts" },
  diet: { one: "Diet plan", add: "New diet plan", edit: "Edit diet plan", empty: "No diet plans yet. Write one and give it to a student, a batch or a style.", title: "Plan name", body: "Note at the top (optional)", from: "Starts" },
  video: { one: "Video", add: "New video", edit: "Edit video", empty: "No videos yet. Paste a YouTube or Google Drive link, or upload a video, to share a lesson.", title: "Title", body: "Short description (optional)", from: "Show from" },
  notification: { one: "Notification", add: "New notification", edit: "Edit notification", empty: "Nothing sent yet. Notifications show under the bell in the app.", title: "Title", body: "Message (optional)", from: "Send at" },
};

export const emptyItem = (kind: ItemKind): ItemInput => ({
  kind, title: "", body: null, imageRef: null, background: kind === "shoutout" ? "night" : "brand", link: null, targets: ["all"],
  startsAt: new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString(), endsAt: null, status: "draft",
  data: kind === "shoutout" ? { people: [], ranked: true }
    : kind === "practice" ? { sections: [{ heading: "Monday", days: [1], items: [{ name: "", detail: null, link: null }] }] }
      : kind === "diet" ? { sections: ["Breakfast", "Lunch", "Dinner"].map((heading) => ({ heading, days: [], items: [{ name: "", detail: null, link: null }] })) }
        : kind === "video" ? { group: null } : {},
});
export const itemInput = ({ kind, title, body, imageRef, background, link, data, targets, startsAt, endsAt, status }: AdminItem): ItemInput =>
  ({ kind, title, body, imageRef, background, link, data, targets, startsAt, endsAt, status });

function itemState(item: AdminItem, now: number): { tone: ForgeStatusTone; label: string } {
  if (item.status === "draft") return { tone: "neutral", label: "Draft" };
  if (item.endsAt && Date.parse(item.endsAt) <= now) return { tone: "neutral", label: "Ended" };
  if (Date.parse(item.startsAt) > now) return { tone: "scheduled", label: "Scheduled" };
  return { tone: "active", label: item.kind === "notification" ? "Sent" : "Showing" };
}

// ---------- Parts of the form that depend on the kind ----------

type Part = { value: ItemInput; onChange: (value: ItemInput) => void };

function PeopleField({ value, onChange, students, onStudent }: Part & { students: StudentNames; onStudent: (id: string, name: string) => void }) {
  const people = value.data.people ?? [];
  const set = (next: typeof people) => onChange({ ...value, data: { ...value.data, people: next } });
  return (
    <fieldset className="space-y-3 sm:col-span-2">
      <legend className={labelClass}>Students in it</legend>
      <label className="flex min-h-10 items-start gap-3 text-sm font-semibold">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={value.data.ranked ?? false} onChange={(e) => onChange({ ...value, data: { ...value.data, ranked: e.target.checked } })} />
        <span>Rank them<span className="block text-xs font-normal text-[var(--color-text-secondary)]">With three or more students the first three stand on winners&apos; steps.</span></span>
      </label>
      {people.length ? <ol className="divide-y divide-[var(--color-border)]">{people.map((person, index) => {
        const name = students[person.memberId] ?? "Student";
        return (
          <li key={person.memberId} className="flex flex-wrap items-center gap-2 py-2">
            <span className="w-6 text-sm font-semibold tabular-nums">{index + 1}</span>
            <span className="min-w-36 flex-1 text-sm">{name}</span>
            <input aria-label={`Note for ${name}`} maxLength={80} placeholder="Note, such as 12 of 12 classes" value={person.note ?? ""} className={`${inputClass} max-w-64`}
              onChange={(e) => set(people.map((p, i) => (i === index ? { ...p, note: e.target.value || null } : p)))} />
            <MoveButtons name={name} index={index} count={people.length} onMove={(to) => set(moved(people, index, to))} />
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${name}`} onClick={() => set(people.filter((_, i) => i !== index))}><Trash2 className="size-4" aria-hidden="true" /></Button>
          </li>
        );
      })}</ol> : null}
      {people.length < 10 ? <MemberCombobox label="Add a student" placeholder="Name, code or phone" value="" onChange={(memberId, option) => {
        if (!memberId || people.some((p) => p.memberId === memberId)) return;
        onStudent(memberId, option ? `${option.displayName}${option.memberCode ? ` (${option.memberCode})` : ""}` : "Student");
        set([...people, { memberId, note: null }]);
      }} /> : null}
      <p className={hintClass}>Other students see a first name and the first letter of the surname.</p>
    </fieldset>
  );
}

function SectionsField({ value, onChange }: Part) {
  const diet = value.kind === "diet";
  const sections = value.data.sections ?? [];
  const set = (next: PlanSection[]) => onChange({ ...value, data: { ...value.data, sections: next } });
  const update = (index: number, patch: Partial<PlanSection>) => set(sections.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const line = (section: PlanSection, index: number, at: number, patch: Partial<PlanSection["items"][number]>) =>
    update(index, { items: section.items.map((item, i) => (i === at ? { ...item, ...patch } : item)) });
  return (
    <fieldset className="space-y-4 sm:col-span-2">
      <legend className={labelClass}>{diet ? "Meals" : "Days"}</legend>
      {sections.map((section, index) => {
        const name = section.heading || `${diet ? "Meal" : "Day"} ${index + 1}`;
        return (
          <div key={index} className="space-y-3 rounded-xl border border-[var(--color-border)] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label={`${diet ? "Meal" : "Day"} ${index + 1} heading`} required maxLength={60} placeholder={diet ? "Breakfast, 8 am" : "Monday: footwork"} value={section.heading} className={`${inputClass} min-w-40 flex-1 font-semibold`} onChange={(e) => update(index, { heading: e.target.value })} />
              <MoveButtons name={name} index={index} count={sections.length} onMove={(to) => set(moved(sections, index, to))} />
              <Button type="button" size="sm" variant="ghost" aria-label={`Copy ${name}`} disabled={sections.length >= 14} onClick={() => set([...sections.slice(0, index + 1), structuredClone(section), ...sections.slice(index + 1)])}><Copy className="size-4" aria-hidden="true" /></Button>
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${name}`} disabled={sections.length === 1} onClick={() => set(sections.filter((_, i) => i !== index))}><Trash2 className="size-4" aria-hidden="true" /></Button>
            </div>
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`Days for ${name}`}>
              {WEEKDAYS.map((day) => {
                const on = section.days.includes(day.value);
                return <button key={day.value} type="button" aria-pressed={on} className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${on ? "border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-accent-ink)]" : "border-[var(--color-border)]"}`}
                  onClick={() => update(index, { days: on ? section.days.filter((d) => d !== day.value) : [...section.days, day.value].sort() })}>{day.short}</button>;
              })}
              <span className="ml-1 text-xs text-[var(--color-text-secondary)]">{section.days.length ? "" : "Every day"}</span>
            </div>
            {section.items.map((item, at) => (
              <div key={at} className="flex flex-wrap items-center gap-2">
                <input aria-label={`${name}, line ${at + 1}`} required maxLength={120} placeholder={diet ? "2 eggs and toast" : "Tatkar, 4 speeds"} value={item.name} className={`${inputClass} min-w-56 flex-[2]`} onChange={(e) => line(section, index, at, { name: e.target.value })} />
                <input aria-label={`${name}, line ${at + 1} details`} maxLength={200} placeholder={diet ? "Details, such as 350 kcal" : "Details, such as 3 rounds"} value={item.detail ?? ""} className={`${inputClass} min-w-32 flex-1`} onChange={(e) => line(section, index, at, { detail: e.target.value || null })} />
                {diet ? null : <input aria-label={`${name}, line ${at + 1} video link`} placeholder="Video link (optional)" value={item.link ?? ""} aria-invalid={Boolean(item.link) && !isWebLink(item.link!)} className={`${inputClass} min-w-32 flex-1 aria-[invalid=true]:border-[var(--color-danger)]`} onChange={(e) => line(section, index, at, { link: e.target.value.trim() || null })} />}
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove line ${at + 1} of ${name}`} disabled={section.items.length === 1} onClick={() => update(index, { items: section.items.filter((_, i) => i !== at) })}><Trash2 className="size-4" aria-hidden="true" /></Button>
              </div>
            ))}
            {section.items.length < 25 ? <Button type="button" size="sm" variant="secondary" onClick={() => update(index, { items: [...section.items, { name: "", detail: null, link: null }] })}><Plus className="size-3.5" aria-hidden="true" />Add a line</Button> : null}
          </div>
        );
      })}
      {sections.length < 14 ? <Button type="button" variant="secondary" onClick={() => {
        const next = sections.length % 7 + 1;
        set([...sections, { heading: diet ? "" : WEEKDAYS.find((d) => d.value === next)?.label ?? "", days: diet ? [] : [next], items: [{ name: "", detail: null, link: null }] }]);
      }}><Plus className="size-4" aria-hidden="true" />{diet ? "Add a meal" : "Add a day"}</Button> : null}
    </fieldset>
  );
}

function OpensField({ value, onChange }: Part) {
  const outside = value.link !== null && !/^(screen|event):/.test(value.link);
  return (
    <>
      <Field id="item-opens" label="Tapping it opens">
        <select id="item-opens" className={inputClass} value={outside ? "link" : value.link ?? ""} onChange={(e) => onChange({ ...value, link: e.target.value === "link" ? "" : e.target.value || null })}>
          <option value="">Nothing</option>
          <optgroup label="App screen">{APP_SCREENS.filter((s) => s.key !== "home" && s.key !== "notices").map((s) => <option key={s.key} value={`screen:${s.key}`}>{s.label}</option>)}</optgroup>
          <option value="link">A link</option>
        </select>
      </Field>
      {outside ? <Field id="item-link" label="Link"><input id="item-link" required placeholder="https://" value={value.link ?? ""} aria-invalid={value.link !== "" && !isButtonTarget(value.link!)} className={`${inputClass} aria-[invalid=true]:border-[var(--color-danger)]`} onChange={(e) => onChange({ ...value, link: e.target.value.trim() })} /></Field> : null}
    </>
  );
}

export function ItemEditor({ value, editing, busy, onChange, onSave, onCancel, context, students, onStudent, groups }: Part & {
  editing: boolean; busy: boolean; onSave: (value: ItemInput) => void; onCancel: () => void; context: FieldContext;
  students: StudentNames; onStudent: (id: string, name: string) => void; groups: string[];
}) {
  const text = KIND_TEXT[value.kind];
  const set = (patch: Partial<ItemInput>) => onChange({ ...value, ...patch });
  const part = { value, onChange };
  return (
    <Card className="space-y-4">
      <CardTitle>{editing ? text.edit : text.add}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        if (!value.targets.length) { context.onError("Choose who gets it: everyone, or at least one batch, style or student."); return; }
        onSave({ ...value, link: value.link || null, status: chosenStatus(e) });
      }}>
        <Field id="item-title" label={text.title} wide><input id="item-title" required maxLength={120} value={value.title} onChange={(e) => set({ title: e.target.value })} className={inputClass} /></Field>
        {value.kind === "video" ? <>
          <VideoField id="item-video" value={value.link} context={context}
            // The still from the video becomes its picture, unless one was chosen already.
            onChange={(link, posterRef) => set({ link, imageRef: value.imageRef ?? posterRef ?? null })} />
          <Field id="item-group" label="List it under (optional)" hint="Videos with the same heading are shown together."><PickOrType id="item-group" value={value.data.group ?? ""} onChange={(group) => set({ data: { ...value.data, group: group || null } })} options={groups}
            emptyLabel="No heading" newLabel="+ New heading" newFieldLabel="New heading" maxLength={40} placeholder="Kathak basics" className={inputClass} /></Field>
        </> : null}
        <Field id="item-body" label={text.body} wide><textarea id="item-body" rows={value.kind === "notification" ? 3 : 2} maxLength={2000} value={value.body ?? ""} onChange={(e) => set({ body: e.target.value || null })} className={`${inputClass} py-2`} /></Field>
        {value.kind === "shoutout" ? <PeopleField {...part} students={students} onStudent={onStudent} /> : null}
        {value.kind === "practice" || value.kind === "diet" ? <SectionsField {...part} /> : null}
        <TargetsField id="item" value={value.targets} onChange={(targets) => set({ targets })} context={context} students={students} onStudent={onStudent} />
        {value.kind === "shoutout" || value.kind === "video" ? <PictureField id="item-picture" value={value.imageRef} onChange={(imageRef) => set({ imageRef })} context={context} /> : null}
        {value.kind === "shoutout" ? <BackgroundField id="item-background" value={value.background} onChange={(background) => set({ background })} /> : null}
        {value.kind === "notification" ? <OpensField {...part} /> : null}
        <Field id="item-start" label={text.from}><input id="item-start" type="datetime-local" required value={toField(value.startsAt, context.zone)} onChange={(e) => { if (e.target.value) set({ startsAt: fromField(e.target.value, context.zone) }); }} className={inputClass} /></Field>
        <Field id="item-end" label={value.kind === "notification" ? "Remove from the app at (optional)" : "Until (optional)"}><input id="item-end" type="datetime-local" value={toField(value.endsAt, context.zone)} onChange={(e) => set({ endsAt: e.target.value ? fromField(e.target.value, context.zone) : null })} className={inputClass} /></Field>
        <EditorButtons published={value.status === "published"} editing={editing} busy={busy} onCancel={onCancel} />
      </form>
    </Card>
  );
}

export function ItemList({ kind, items, busy, now, context, students, when, onEdit, onCopy, onToggle, onDelete }: {
  kind: ItemKind; items: AdminItem[]; busy: boolean; now: number; context: FieldContext; students: StudentNames; when: (iso: string) => string;
  onEdit: (item: AdminItem) => void; onCopy: (item: AdminItem) => void; onToggle: (item: AdminItem) => void; onDelete: (item: AdminItem) => void;
}) {
  if (!items.length) return <Card><p className="text-sm text-[var(--color-text-secondary)]">{KIND_TEXT[kind].empty}</p></Card>;
  return (
    <Card>
      <ul className="divide-y divide-[var(--color-border)]">
        {items.map((item) => {
          const state = itemState(item, now);
          const on = item.status === "published";
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-40 flex-1">
                <p className="text-sm font-semibold break-words">{item.title}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">For {targetsText(item.targets, context, students)}, from {when(item.startsAt)}{item.endsAt ? ` until ${when(item.endsAt)}` : ""}</p>
              </div>
              <StatusBadge tone={state.tone} label={state.label} />
              <div className="flex flex-wrap items-center gap-1">
                <Button type="button" size="sm" variant="secondary" disabled={busy} aria-label={`${on ? "Hide" : "Show"} ${item.title}`} onClick={() => onToggle(item)}>{on ? <><EyeOff className="size-3.5" aria-hidden="true" />Hide</> : <><Eye className="size-3.5" aria-hidden="true" />Show</>}</Button>
                <Button type="button" size="sm" variant="secondary" aria-label={`Edit ${item.title}`} onClick={() => onEdit(item)}><Pencil className="size-3.5" aria-hidden="true" />Edit</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Make a copy of ${item.title}`} onClick={() => onCopy(item)}><Copy className="size-4" aria-hidden="true" /></Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${item.title}`} onClick={() => onDelete(item)}><Trash2 className="size-4" aria-hidden="true" /></Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
