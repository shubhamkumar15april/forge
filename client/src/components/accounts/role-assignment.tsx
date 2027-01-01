"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { roleLabel } from "@/lib/wording";
import type { StaffRole } from "./role-editor";

export interface AssignableUser {
  id: string;
  displayName: string;
  role: string;
  version: number;
  branchIds?: string[];
  staffRoles?: Record<string, { id: string; name: string }>;
}

/** Choose a custom role for one person in each branch they work in. */
export function RoleAssignment({ user, onSaved, onClose }: { user: AssignableUser; onSaved: () => Promise<void> | void; onClose: () => void }) {
  const { branches, branchId, apiFetch } = useSession();
  const [roles, setRoles] = useState<StaffRole[] | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branchIds = user.branchIds ?? (branchId ? [branchId] : []);

  useEffect(() => {
    let active = true;
    apiFetch<{ items: StaffRole[] }>("/api/v1/roles")
      .then(({ data }) => { if (active) setRoles(data.items); })
      .catch((err) => { if (active) setError(err instanceof ApiProblemError ? err.message : "Could not load the roles."); });
    return () => { active = false; };
  }, [apiFetch]);

  const options = (roles ?? []).filter((role) => (role.baseRole === "trainer") === (user.role === "trainer"));
  const valueFor = (id: string) => choice[id] ?? user.staffRoles?.[id]?.id ?? "";

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/users/${user.id}/roles`, {
        method: "PUT",
        ifMatch: user.version,
        body: { assignments: branchIds.map((id) => ({ branchId: id, staffRoleId: valueFor(id) || null })) },
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not save the role.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Role for {user.displayName}</CardTitle>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
      </div>
      <form onSubmit={save} className="max-w-md space-y-3">
        {branchIds.map((id) => (
          <div key={id}>
            <label htmlFor={`role-${id}`} className="mb-1 block text-xs font-medium">{branches.find((branch) => branch.id === id)?.name ?? "This branch"}</label>
            <select id={`role-${id}`} disabled={!roles} value={valueFor(id)} onChange={(event) => setChoice({ ...choice, [id]: event.target.value })}
              className="min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm">
              <option value="">{roleLabel(user.role)} (standard)</option>
              {options.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
          </div>
        ))}
        {roles && options.length === 0 ? (
          <p className="text-xs text-[var(--color-text-secondary)]">
            No custom role fits this login yet. <Link href="/accounts/roles" className="text-[var(--color-accent-text)] underline underline-offset-2">Create one</Link>
          </p>
        ) : null}
        <p className="text-xs text-[var(--color-text-secondary)]">A custom role decides everything this person can do in that branch. It takes effect straight away.</p>
        {error ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{error}</p> : null}
        <Button type="submit" size="sm" loading={saving} disabled={!roles}>Save role</Button>
      </form>
    </Card>
  );
}
