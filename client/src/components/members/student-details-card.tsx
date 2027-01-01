"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { MoneyInput } from "@/components/ui/money-input";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { errorText, inputClass, mutedClass } from "@/components/batches/shared";
import { Field, PictureField, profileBody, ProfileFields, type ProfileValues } from "@/components/members/student-fields";
import { useSession } from "@/lib/auth/session-context";
import { formatMoneyMinor } from "@/lib/format";
import { ageFrom, GENDERS, labelFor, MARITAL_STATUSES, uploadStudentFile } from "@/lib/students/profile";

export interface StudentDetails {
  gender?: string | null; maritalStatus?: string | null; dateOfBirth?: string | null; address?: string | null;
  emergencyContact?: string | null; emergencyRelation?: string | null; expiresOn?: string | null;
  discountMinor?: number | null; discountLeft?: number | null;
  hasPhoto?: boolean; hasDocument1?: boolean; hasDocument2?: boolean;
}

type FileKind = "photo" | "document1" | "document2";
const FILES: { kind: FileKind; label: string; has: "hasPhoto" | "hasDocument1" | "hasDocument2"; ref: string }[] = [
  { kind: "photo", label: "Profile photo", has: "hasPhoto", ref: "photoRef" },
  { kind: "document1", label: "Document 1", has: "hasDocument1", ref: "document1Ref" },
  { kind: "document2", label: "Document 2", has: "hasDocument2", ref: "document2Ref" },
];

const valuesOf = (d: StudentDetails): ProfileValues => ({
  emergencyContact: d.emergencyContact ?? "", emergencyRelation: d.emergencyRelation ?? "", gender: d.gender ?? "",
  maritalStatus: d.maritalStatus ?? "", dateOfBirth: d.dateOfBirth ?? "", address: d.address ?? "",
});

/** The joining-form details on a student's page, with their photo and documents. */
export function StudentDetailsCard({ studentId, version, details, currency, today, canEdit, showDiscount, onSaved }: {
  studentId: string; version: number; details: StudentDetails; currency: string; today: string;
  canEdit: boolean; showDiscount: boolean;
  /** Loads the profile again, so the next change has the new version. */
  onSaved: () => void | Promise<void>;
}) {
  const { apiFetch } = useSession();
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(() => valuesOf(details));
  const [expiresOn, setExpiresOn] = useState("");
  const [discount, setDiscount] = useState("");
  const [times, setTimes] = useState("");
  const [files, setFiles] = useState<Partial<Record<FileKind, File | null>>>({});
  const [removed, setRemoved] = useState<Partial<Record<FileKind, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const age = ageFrom(details.dateOfBirth ?? "", today);
  const fileUrl = (kind: FileKind) => `/api/v1/members/${studentId}/files/${kind}?v=${version}`;

  const open = () => {
    setValues(valuesOf(details));
    setExpiresOn(details.expiresOn ?? "");
    setDiscount(details.discountMinor ? String(details.discountMinor / 100) : "");
    setTimes(details.discountLeft == null ? "" : String(details.discountLeft));
    setFiles({});
    setRemoved({});
    setError(null);
    setEditing(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { ...profileBody(values), expiresOn: expiresOn || null };
      for (const file of FILES) {
        const chosen = files[file.kind];
        if (chosen) body[file.ref] = await uploadStudentFile(apiFetch, chosen);
        else if (removed[file.kind]) body[file.ref] = null;
      }
      if (showDiscount) {
        const minor = Math.round((Number(discount) || 0) * 100) || null;
        const left = times ? Math.floor(Number(times)) : null;
        if (minor !== (details.discountMinor ?? null) || left !== (details.discountLeft ?? null)) {
          body.discountMinor = minor;
          body.discountTimes = left || null;
        }
      }
      await apiFetch(`/api/v1/members/${studentId}`, { method: "PATCH", ifMatch: version, body });
      setEditing(false);
      await onSaved();
    } catch (problem) {
      setError(errorText(problem, "The details could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const discountText = !details.discountMinor || details.discountLeft === 0 ? null
    : `${formatMoneyMinor(details.discountMinor, currency)} ${details.discountLeft == null ? "off every time" : `off the next ${details.discountLeft} payment${details.discountLeft === 1 ? "" : "s"}`}`;
  const rows: [string, string | null | undefined][] = [
    ["Gender", details.gender ? labelFor(GENDERS, details.gender) : null],
    ["Status", details.maritalStatus ? labelFor(MARITAL_STATUSES, details.maritalStatus) : null],
    ["Date of birth", details.dateOfBirth ? `${details.dateOfBirth}${age === null ? "" : ` (${age} years)`}` : null],
    ["Emergency contact", details.emergencyContact ? `${details.emergencyContact}${details.emergencyRelation ? ` (${details.emergencyRelation})` : ""}` : null],
    ["Address", details.address],
    ["Membership valid till", details.expiresOn],
    ...(showDiscount ? [["Discount", discountText] as [string, string | null]] : []),
  ];

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>Student details</CardTitle>
        {canEdit && !editing ? <Button type="button" size="sm" variant="secondary" onClick={open}>Edit details</Button> : null}
      </div>

      {editing ? (
        <form onSubmit={save} noValidate onChange={() => setError(null)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <ProfileFields idPrefix="edit" value={values} onChange={setValues} today={today} required={false} />
            <Field id="edit-expires" label="Membership valid till">
              <input id="edit-expires" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={inputClass} />
            </Field>
            {showDiscount ? (
              <div className="grid grid-cols-2 gap-3">
                <Field id="edit-discount" label={`Discount (${currency})`}>
                  <MoneyInput
                    id="edit-discount"
                    value={discount}
                    symbol={currency === "INR" ? "₹" : ""}
                    onValueChange={setDiscount}
                    className={inputClass}
                  />
                </Field>
                <Field id="edit-discount-times" label="Payments left">
                  <WholeNumberInput id="edit-discount-times" value={times} onValueChange={setTimes} placeholder="Every time" className={inputClass} />
                </Field>
              </div>
            ) : <div className="hidden sm:block" />}
            {FILES.map((file) => (
              <div key={file.kind}>
                <PictureField id={`edit-${file.kind}`} label={details[file.has] ? `Replace ${file.label.toLowerCase()}` : file.label}
                  file={files[file.kind] ?? null} onChange={(chosen) => setFiles((now) => ({ ...now, [file.kind]: chosen }))} />
                {details[file.has] ? (
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" className="size-5" checked={Boolean(removed[file.kind])} onChange={(e) => setRemoved((now) => ({ ...now, [file.kind]: e.target.checked }))} />
                    Remove the current one
                  </label>
                ) : null}
              </div>
            ))}
          </div>
          {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>Save details</Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          {details.hasPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element -- a private photo served by a short-lived link
            <img src={fileUrl("photo")} alt="Profile photo" className="size-24 shrink-0 rounded-xl object-cover" />
          ) : null}
          <dl className="grid min-w-0 flex-1 basis-64 gap-x-6 gap-y-3 sm:grid-cols-2">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt className={mutedClass}>{label}</dt>
                <dd className="text-sm break-words">{value || "Not given"}</dd>
              </div>
            ))}
            {canEdit && (details.hasDocument1 || details.hasDocument2) ? (
              <div>
                <dt className={mutedClass}>ID documents</dt>
                <dd className="flex gap-4 text-sm">
                  {details.hasDocument1 ? <a href={fileUrl("document1")} target="_blank" rel="noreferrer" className="font-semibold underline">Document 1</a> : null}
                  {details.hasDocument2 ? <a href={fileUrl("document2")} target="_blank" rel="noreferrer" className="font-semibold underline">Document 2</a> : null}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      )}
    </Card>
  );
}
