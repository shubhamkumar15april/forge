"use client";

import React from "react";
import { X } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import type { StudentNames } from "@/lib/student-app/admin-api";
import { inputClass, labelClass, type FieldContext } from "./fields";

export function targetLabel(target: string, context: FieldContext, students: StudentNames): string {
  if (target === "all") return "all students";
  const [kind, id = ""] = target.split(":");
  if (kind === "batch") return context.batches.find((b) => b.id === id)?.name ?? "A batch that has ended";
  if (kind === "style") return `${context.styles.find((s) => s.id === id)?.name ?? "A dance style"} (style)`;
  return students[id] ?? "Student";
}

export const targetsText = (targets: string[], context: FieldContext, students: StudentNames) =>
  targets.length > 2 ? `${targetLabel(targets[0]!, context, students)} and ${targets.length - 1} more` : targets.map((t) => targetLabel(t, context, students)).join(", ");

/** A picked student, batch or style that can be taken off again. */
export function Pill({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="inline-flex items-center gap-1 rounded-full bg-[var(--color-bg-subtle)] py-1 pl-3 pr-1 text-sm">
      {label}
      <button type="button" aria-label={`Remove ${label}`} className="inline-flex size-8 items-center justify-center rounded-full hover:bg-[var(--color-bg-hover)]" onClick={onRemove}><X className="size-3.5" aria-hidden="true" /></button>
    </li>
  );
}

/** Everyone, or any mix of batches, dance styles and single students. */
export function TargetsField({ id, legend = "Who gets it", value, onChange, context, students, onStudent }: {
  id: string; legend?: string; value: string[]; onChange: (value: string[]) => void; context: FieldContext; students: StudentNames; onStudent: (id: string, name: string) => void;
}) {
  const everyone = value.includes("all");
  const add = (target: string) => { if (target && !value.includes(target)) onChange([...value.filter((t) => t !== "all"), target]); };
  return (
    <fieldset className="space-y-3 sm:col-span-2">
      <legend className={labelClass}>{legend}</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <label className="flex min-h-10 items-center gap-2"><input type="radio" name={`${id}-who`} className="size-5" checked={everyone} onChange={() => onChange(["all"])} />All students in this branch</label>
        <label className="flex min-h-10 items-center gap-2"><input type="radio" name={`${id}-who`} className="size-5" checked={!everyone} onChange={() => onChange([])} />Only the ones I choose</label>
      </div>
      {everyone ? null : (
        <>
          {value.length ? <ul className="flex flex-wrap gap-2">{value.map((t) => <Pill key={t} label={targetLabel(t, context, students)} onRemove={() => onChange(value.filter((v) => v !== t))} />)}</ul>
            : <p className="text-sm text-[var(--color-text-secondary)]">Add at least one batch, style or student.</p>}
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-group`} className={labelClass}>Add a batch or style</label>
              <select id={`${id}-group`} className={inputClass} value="" onChange={(e) => add(e.target.value)}>
                <option value="">Choose…</option>
                {context.batches.length ? <optgroup label="Batches">{context.batches.map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}</optgroup> : null}
                {context.styles.length ? <optgroup label="Dance styles">{context.styles.map((s) => <option key={s.id} value={`style:${s.id}`}>{s.name}</option>)}</optgroup> : null}
              </select>
            </div>
            <MemberCombobox id={`${id}-student`} label="Or add one student" placeholder="Name, code or phone" value="" onChange={(memberId, option) => {
              if (!memberId) return;
              onStudent(memberId, option ? `${option.displayName}${option.memberCode ? ` (${option.memberCode})` : ""}` : "Student");
              add(`student:${memberId}`);
            }} />
          </div>
        </>
      )}
    </fieldset>
  );
}
