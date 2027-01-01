"use client";

import React, { useEffect, useRef, useState } from "react";
import { inputClass, labelClass, mutedClass } from "@/components/batches/shared";
import { ageFrom, GENDERS, MARITAL_STATUSES, PICTURE_ACCEPT, RELATIONS } from "@/lib/students/profile";

/** The personal details asked for when a student joins, and editable on their profile later. */
export interface ProfileValues {
  emergencyContact: string; emergencyRelation: string; gender: string; maritalStatus: string; dateOfBirth: string; address: string;
}
export const EMPTY_PROFILE: ProfileValues = { emergencyContact: "", emergencyRelation: "", gender: "", maritalStatus: "", dateOfBirth: "", address: "" };

export const profileBody = (v: ProfileValues) => ({
  emergencyContact: v.emergencyContact.trim() || null,
  emergencyRelation: v.emergencyContact.trim() ? v.emergencyRelation || null : null,
  gender: v.gender || null,
  maritalStatus: v.maritalStatus || null,
  dateOfBirth: v.dateOfBirth || null,
  address: v.address.trim() || null,
});

export function Field({ id, label, required, hint, className = "", children }: {
  id: string; label: string; required?: boolean; hint?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>{label}{required ? <span aria-hidden="true"> *</span> : null}</label>
      {children}
      {hint ? <p className={`mt-1 ${mutedClass}`}>{hint}</p> : null}
    </div>
  );
}

export function ProfileFields({ idPrefix, value, onChange, today, required = true }: {
  idPrefix: string; value: ProfileValues; onChange: (next: ProfileValues) => void; today: string;
  /** Off when editing, so students added before these were asked for can still be saved. */
  required?: boolean;
}) {
  const set = (patch: Partial<ProfileValues>) => onChange({ ...value, ...patch });
  const age = ageFrom(value.dateOfBirth, today);
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      <Field id={id("emergency")} label="Emergency contact">
        <input id={id("emergency")} type="tel" maxLength={32} value={value.emergencyContact} onChange={(e) => set({ emergencyContact: e.target.value })} className={inputClass} />
      </Field>
      {value.emergencyContact.trim() ? (
        <Field id={id("relation")} label="Relation">
          <select id={id("relation")} value={value.emergencyRelation} onChange={(e) => set({ emergencyRelation: e.target.value })} className={inputClass}>
            <option value="">Select</option>
            {RELATIONS.map((relation) => <option key={relation} value={relation}>{relation}</option>)}
          </select>
        </Field>
      ) : <div className="hidden sm:block" />}
      <Field id={id("gender")} label="Gender" required={required}>
        <select id={id("gender")} required={required} value={value.gender} onChange={(e) => set({ gender: e.target.value })} className={inputClass}>
          <option value="">Select</option>
          {GENDERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
      <Field id={id("marital")} label="Status" required={required}>
        <select id={id("marital")} required={required} value={value.maritalStatus} onChange={(e) => set({ maritalStatus: e.target.value })} className={inputClass}>
          <option value="">Select</option>
          {MARITAL_STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>
      <Field id={id("dob")} label="Date of birth">
        <input id={id("dob")} type="date" max={today} value={value.dateOfBirth} onChange={(e) => set({ dateOfBirth: e.target.value })} className={inputClass} />
      </Field>
      <Field id={id("age")} label="Age">
        <output id={id("age")} className={`${inputClass} flex items-center`}>{age === null ? "From date of birth" : `${age} years`}</output>
      </Field>
      <Field id={id("address")} label="Address" className="sm:col-span-2">
        <textarea id={id("address")} rows={2} maxLength={500} value={value.address} onChange={(e) => set({ address: e.target.value })} className={`${inputClass} py-2`} />
      </Field>
    </>
  );
}

/** One optional picture, with a small preview of what was chosen. */
export function PictureField({ id, label, file, onChange, hint }: { id: string; label: string; file: File | null; onChange: (file: File | null) => void; hint?: string }) {
  const [preview, setPreview] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only while the file is chosen
    setPreview(url);
    return () => { URL.revokeObjectURL(url); setPreview(null); };
  }, [file]);
  return (
    <Field id={id} label={label} hint={hint}>
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, not a page image */}
        {preview ? <img src={preview} alt="" className="size-11 shrink-0 rounded-lg object-cover" /> : null}
        <input ref={input} id={id} type="file" accept={PICTURE_ACCEPT} onChange={(e) => onChange(e.target.files?.[0] ?? null)}
          className="min-h-11 w-full min-w-0 text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-[var(--color-border)] file:bg-[var(--color-bg-subtle)] file:px-3 file:text-sm file:text-[var(--color-text-primary)]" />
        {file ? (
          <button type="button" className="min-h-11 shrink-0 text-sm font-semibold underline"
            onClick={() => { if (input.current) input.current.value = ""; onChange(null); }}>
            Remove
          </button>
        ) : null}
      </div>
    </Field>
  );
}
