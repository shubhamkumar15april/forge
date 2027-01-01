"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Star, Trash2, UserPlus } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDanceApi, type Guardian, type GuardianInput } from "@/lib/dance/dance-api";

const RELATIONSHIPS = ["mother", "father", "parent", "grandparent", "sibling", "guardian", "other"] as const;
const inputClass = "min-h-11 w-full rounded-lg border border-[var(--color-border)] px-3 text-sm";

/**
 * Parents and guardians of a student. For minors, fees, reminders and (later) app
 * access go to the guardians marked for them. Media consent records whether the
 * child may be photographed or recorded in class.
 */
export function GuardiansPanel({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const api = useDanceApi();
  const [items, setItems] = useState<Guardian[]>([]);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<GuardianInput>({ relationship: "mother", receivesBilling: true, receivesReminders: true, mediaConsent: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setItems(await api.listGuardians(memberId)), [api, memberId]);

  useEffect(() => {
    let active = true;
    api.listGuardians(memberId)
      .then((rows) => active && setItems(rows))
      .catch((e) => active && setError(e instanceof Error ? e.message : "Could not load guardians."));
    return () => {
      active = false;
    };
  }, [api, memberId]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (g: Guardian, key: "receivesBilling" | "receivesReminders" | "mediaConsent" | "isPrimary") =>
    void run(() => api.updateGuardian(memberId, g, { [key]: key === "isPrimary" ? true : !g[key] }));

  return (
    <Card className="space-y-3" data-testid="guardians-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>Parents &amp; guardians</CardTitle>
          <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
            Fees and reminders for young students go to the guardians ticked below.
          </p>
        </div>
        {canEdit && !adding ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => setAdding(true)}>
            <UserPlus className="size-3.5" aria-hidden="true" /> Add guardian
          </Button>
        ) : null}
      </div>

      {error ? <p role="alert" className="text-xs text-[var(--color-danger-text)]">{error}</p> : null}

      {adding ? (
        <form
          className="grid gap-3 rounded-xl border border-[var(--color-border)] p-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.addGuardian(memberId, draft);
              setAdding(false);
              setDraft({ relationship: "mother", receivesBilling: true, receivesReminders: true, mediaConsent: false });
            });
          }}
        >
          <div>
            <label htmlFor="guardian-name" className="mb-1 block text-xs font-semibold">Full name</label>
            <input id="guardian-name" required maxLength={200} value={draft.fullName ?? ""} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label htmlFor="guardian-relationship" className="mb-1 block text-xs font-semibold">Relationship</label>
            <select id="guardian-relationship" value={draft.relationship} onChange={(e) => setDraft({ ...draft, relationship: e.target.value })} className={`${inputClass} capitalize`}>
              {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="guardian-phone" className="mb-1 block text-xs font-semibold">Phone</label>
            <input id="guardian-phone" type="tel" maxLength={32} value={draft.phone ?? ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value || null })} className={inputClass} />
          </div>
          <div>
            <label htmlFor="guardian-email" className="mb-1 block text-xs font-semibold">Email</label>
            <input id="guardian-email" type="email" maxLength={320} value={draft.email ?? ""} onChange={(e) => setDraft({ ...draft, email: e.target.value || null })} className={inputClass} />
          </div>
          <div className="flex flex-wrap gap-4 text-xs sm:col-span-2">
            {([
              ["receivesBilling", "Gets fee invoices"],
              ["receivesReminders", "Gets reminders"],
              ["mediaConsent", "Allows photos & recording"],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={Boolean(draft[key])} onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
                {label}
              </label>
            ))}
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" size="sm" loading={busy} disabled={!draft.fullName?.trim() || (!draft.phone && !draft.email)}>Save guardian</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </form>
      ) : null}

      {items.length ? (
        <ul className="divide-y divide-[var(--color-border)]">
          {items.map((g) => (
            <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  {g.fullName}
                  <span className="text-xs font-normal capitalize text-[var(--color-text-secondary)]">{g.relationship}</span>
                  {g.isPrimary ? <StatusBadge tone="active" label="Primary" /> : null}
                </p>
                <p className="text-xs text-[var(--color-text-secondary)]">{[g.phone, g.email].filter(Boolean).join(" · ")}</p>
                <div className="mt-1 flex flex-wrap gap-3 text-xs">
                  {([
                    ["receivesBilling", "Fees"],
                    ["receivesReminders", "Reminders"],
                    ["mediaConsent", "Media consent"],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={g[key]} disabled={!canEdit || busy} onChange={() => toggle(g, key)} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              {canEdit ? (
                <div className="flex gap-1">
                  {!g.isPrimary ? (
                    <Button type="button" size="sm" variant="ghost" aria-label={`Make ${g.fullName} the primary guardian`} disabled={busy} onClick={() => toggle(g, "isPrimary")}>
                      <Star className="size-3.5" aria-hidden="true" />
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${g.fullName}`} disabled={busy}
                    onClick={() => void run(() => api.removeGuardian(memberId, g.id))}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : !adding ? (
        <p className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
          <ShieldCheck className="size-3.5" aria-hidden="true" /> No guardians added. Add one for students under 18.
        </p>
      ) : null}
    </Card>
  );
}
