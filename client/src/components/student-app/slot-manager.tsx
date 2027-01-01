"use client";

import React, { useEffect, useState } from "react";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { formatWeekdays, WEEKDAYS } from "@/lib/dance/dance-api";
import type { AdminBooking, AdminSlot, SlotInput, StudentNames } from "@/lib/student-app/admin-api";
import { Field, inputClass, labelClass, type FieldContext } from "./fields";
import { Pill, TargetsField, targetsText } from "./targets-field";

export const emptySlot = (): SlotInput => ({
  name: "", details: null, instructor: null, room: null, weekdays: [1, 2, 3, 4, 5, 6], startTime: "16:00", endTime: "20:00", slotMinutes: 60, places: 1,
  daysAhead: 14, cancelHours: 4, maxActive: 2, closedDays: [], targets: ["all"], status: "active",
});
export const slotInput = ({ name, details, instructor, room, weekdays, startTime, endTime, slotMinutes, places, daysAhead, cancelHours, maxActive, closedDays, targets, status }: AdminSlot): SlotInput =>
  ({ name, details, instructor, room, weekdays, startTime, endTime, slotMinutes, places, daysAhead, cancelHours, maxActive, closedDays, targets, status });

export function SlotEditor({ value, editing, busy, onChange, onSave, onCancel, context, students, onStudent }: {
  value: SlotInput; editing: boolean; busy: boolean; onChange: (value: SlotInput) => void; onSave: () => void; onCancel: () => void;
  context: FieldContext; students: StudentNames; onStudent: (id: string, name: string) => void;
}) {
  const set = (patch: Partial<SlotInput>) => onChange({ ...value, ...patch });
  const number = (key: "slotMinutes" | "places" | "daysAhead" | "cancelHours" | "maxActive", id: string, label: string, min: number, max: number, hint?: string) => (
    <Field id={id} label={label} hint={hint}>
      <WholeNumberInput id={id} required className={inputClass} value={Number.isNaN(value[key]) ? "" : String(value[key])} onValueChange={(raw) => set({ [key]: raw === "" ? Number.NaN : Math.min(max, Math.max(min === 0 ? 0 : 0, Number(raw))) })} />
    </Field>
  );
  return (
    <Card className="space-y-4">
      <CardTitle>{editing ? "Edit slots" : "New slots"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        if (!value.weekdays.length) { context.onError("Choose at least one day of the week."); return; }
        if (!value.targets.length) { context.onError("Choose who can book: everyone, or at least one batch, style or student."); return; }
        onSave();
      }}>
        <Field id="slot-name" label="What students book" wide><input id="slot-name" required maxLength={80} placeholder="Personal training, Studio practice, Free trial" className={inputClass} value={value.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field id="slot-details" label="Details (optional)" wide><textarea id="slot-details" rows={2} maxLength={500} className={`${inputClass} py-2`} value={value.details ?? ""} onChange={(e) => set({ details: e.target.value || null })} /></Field>
        <Field id="slot-instructor" label="Instructor (optional)"><input id="slot-instructor" maxLength={120} className={inputClass} value={value.instructor ?? ""} onChange={(e) => set({ instructor: e.target.value || null })} /></Field>
        <Field id="slot-room" label="Studio (optional)"><input id="slot-room" maxLength={120} className={inputClass} value={value.room ?? ""} onChange={(e) => set({ room: e.target.value || null })} /></Field>
        <fieldset className="sm:col-span-2">
          <legend className={labelClass}>Open on</legend>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map((day) => {
              const on = value.weekdays.includes(day.value);
              return <Button key={day.value} type="button" size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => set({ weekdays: on ? value.weekdays.filter((d) => d !== day.value) : [...value.weekdays, day.value].sort() })}>{day.short}</Button>;
            })}
          </div>
        </fieldset>
        <Field id="slot-start" label="First slot starts"><input id="slot-start" type="time" required className={inputClass} value={value.startTime} onChange={(e) => set({ startTime: e.target.value })} /></Field>
        <Field id="slot-end" label="Last slot ends by"><input id="slot-end" type="time" required min={value.startTime} className={inputClass} value={value.endTime} onChange={(e) => set({ endTime: e.target.value })} /></Field>
        {number("slotMinutes", "slot-minutes", "Minutes in one slot", 10, 480)}
        {number("places", "slot-places", "Students per slot", 1, 200, "Use 1 for one-to-one training.")}
        {number("maxActive", "slot-max", "Upcoming bookings per student", 1, 30)}
        {number("daysAhead", "slot-ahead", "Can book this many days ahead", 1, 60)}
        {number("cancelHours", "slot-cancel", "Can cancel until this many hours before", 0, 168)}
        <div>
          <Field id="slot-closed" label="Closed on (optional)" hint="Holidays and other days off.">
            <input id="slot-closed" type="date" className={inputClass} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              onBlur={(e) => { const day = e.target.value; if (day && !value.closedDays.includes(day)) set({ closedDays: [...value.closedDays, day].sort() }); e.target.value = ""; }} />
          </Field>
          {value.closedDays.length ? <ul className="mt-2 flex flex-wrap gap-2">{value.closedDays.map((day) => <Pill key={day} label={new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" })} onRemove={() => set({ closedDays: value.closedDays.filter((d) => d !== day) })} />)}</ul> : null}
        </div>
        <TargetsField id="slot" legend="Who can book" value={value.targets} onChange={(targets) => set({ targets })} context={context} students={students} onStudent={onStudent} />
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" loading={busy}>{editing ? "Save changes" : "Open for booking"}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Close</Button>
        </div>
      </form>
    </Card>
  );
}

export function SlotList({ slots, busy, context, students, onEdit, onPause, onDelete }: {
  slots: AdminSlot[]; busy: boolean; context: FieldContext; students: StudentNames; onEdit: (slot: AdminSlot) => void; onPause: (slot: AdminSlot) => void; onDelete: (slot: AdminSlot) => void;
}) {
  if (!slots.length) return <Card><p className="text-sm text-[var(--color-text-secondary)]">Nothing to book yet. Open slots for personal training, studio practice or free trials, and students pick a time in the app.</p></Card>;
  return (
    <Card>
      <ul className="divide-y divide-[var(--color-border)]">
        {slots.map((slot) => {
          const paused = slot.status === "paused";
          return (
            <li key={slot.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-40 flex-1">
                <p className="text-sm font-semibold break-words">{slot.name}</p>
                <p className="text-xs text-[var(--color-text-secondary)]">{formatWeekdays(slot.weekdays)}, {slot.startTime} to {slot.endTime}. {slot.slotMinutes} min, {slot.places === 1 ? "one student" : `${slot.places} students`} at a time. For {targetsText(slot.targets, context, students)}.</p>
              </div>
              <StatusBadge tone={paused ? "neutral" : "active"} label={paused ? "Paused" : `${slot.upcoming ?? 0} booked`} />
              <div className="flex flex-wrap items-center gap-1">
                <Button type="button" size="sm" variant="secondary" disabled={busy} aria-label={`${paused ? "Open" : "Pause"} ${slot.name}`} onClick={() => onPause(slot)}>{paused ? <><Play className="size-3.5" aria-hidden="true" />Open</> : <><Pause className="size-3.5" aria-hidden="true" />Pause</>}</Button>
                <Button type="button" size="sm" variant="secondary" aria-label={`Edit ${slot.name}`} onClick={() => onEdit(slot)}><Pencil className="size-3.5" aria-hidden="true" />Edit</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${slot.name}`} onClick={() => onDelete(slot)}><Trash2 className="size-4" aria-hidden="true" /></Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function BookingList({ load, when, busy, onCancel, refresh }: { load: () => Promise<AdminBooking[]>; when: (iso: string) => string; busy: boolean; onCancel: (booking: AdminBooking) => void; refresh: number }) {
  const [bookings, setBookings] = useState<AdminBooking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    load().then((items) => { if (active) { setBookings(items); setError(null); } }, (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the bookings."); });
    return () => { active = false; };
  }, [load, refresh]);
  return (
    <Card className="space-y-3">
      <CardTitle>Upcoming bookings</CardTitle>
      {error ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{error}</p> : !bookings ? <p className="text-sm text-[var(--color-text-secondary)]">Loading bookings…</p>
        : bookings.length ? (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-32 font-semibold tabular-nums">{when(b.startsAt)}</span>
                <span className="min-w-40 flex-1">{b.memberName} <span className="text-xs text-[var(--color-text-secondary)]">{b.memberCode}, {b.name}</span></span>
                <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Cancel ${b.name} for ${b.memberName}`} onClick={() => onCancel(b)}>Cancel booking</Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[var(--color-text-secondary)]">No upcoming bookings.</p>}
    </Card>
  );
}
