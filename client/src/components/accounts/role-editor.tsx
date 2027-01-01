"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import {
  PERMISSION_GROUPS, grantablePermissions, normalizePermissions, rolePermissions, type OfficeRole, type Permission,
} from "@/lib/access/permissions";
import { roleLabel } from "@/lib/wording";

export interface StaffRole {
  id: string;
  name: string;
  description: string | null;
  baseRole: OfficeRole;
  permissions: string[];
  version: number;
  peopleCount: number;
}

export type RoleDraft = Pick<StaffRole, "name" | "description" | "baseRole" | "permissions"> & { id?: string; version?: number };

export const BASE_ROLES: readonly OfficeRole[] = ["manager", "reception", "trainer"];

const inputClass = "min-h-10 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-2 text-sm";

/** The tick boxes of one role. Ticking something also ticks what it cannot work without. */
export function RoleEditor({ initial, saving, error, onSave, onCancel }: {
  initial: RoleDraft;
  saving: boolean;
  error: string | null;
  onSave: (draft: RoleDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<RoleDraft>(initial);
  const allowed = new Set<string>(grantablePermissions(draft.baseRole));
  const chosen = new Set(draft.permissions);

  const toggle = (key: Permission, on: boolean) => setDraft((prev) => {
    if (on) return { ...prev, permissions: normalizePermissions([...prev.permissions, key], prev.baseRole) };
    // Also untick whatever needs the item that was just switched off.
    const rest = prev.permissions.filter((item) => item !== key);
    return { ...prev, permissions: rest.filter((item) => !normalizePermissions([item], prev.baseRole).includes(key)) };
  });

  return (
    <Card>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <CardTitle>{draft.id ? `Edit ${initial.name}` : "New role"}</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="role-name" className="mb-1 block text-xs font-medium">Role name</label>
            <input id="role-name" required maxLength={60} placeholder="Accountant" className={inputClass} value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </div>
          <div>
            <label htmlFor="role-base" className="mb-1 block text-xs font-medium">Start from</label>
            <select id="role-base" className={inputClass} value={draft.baseRole}
              onChange={(event) => {
                const baseRole = event.target.value as OfficeRole;
                setDraft({ ...draft, baseRole, permissions: rolePermissions(baseRole) });
              }}>
              {BASE_ROLES.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="role-note" className="mb-1 block text-xs font-medium">Note (optional)</label>
            <input id="role-note" maxLength={200} placeholder="Who this role is for" className={inputClass} value={draft.description ?? ""}
              onChange={(event) => setDraft({ ...draft, description: event.target.value || null })} />
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {PERMISSION_GROUPS.map((group) => {
            const items = group.permissions.filter((item) => allowed.has(item.key));
            if (!items.length) return null;
            const count = items.filter((item) => chosen.has(item.key)).length;
            return (
              <fieldset key={group.key} className="rounded-lg border border-[var(--color-border)] px-3 pt-1 pb-2">
                <legend className="px-1 text-xs font-medium text-[var(--color-text-primary)]">
                  {group.label} <span className="font-normal text-[var(--color-text-secondary)] tabular-nums">{count}/{items.length}</span>
                </legend>
                {items.map((item) => (
                  <label key={item.key} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs text-[var(--color-text-secondary)]">
                    <input type="checkbox" checked={chosen.has(item.key)} onChange={(event) => toggle(item.key, event.target.checked)} />
                    <span className={chosen.has(item.key) ? "text-[var(--color-text-primary)]" : ""}>
                      {item.label}
                      {"sensitive" in item ? (
                        <span className="ml-1.5 rounded bg-[var(--color-warning-bg)] px-1 py-px text-xs text-[var(--color-warning-text)]">Sensitive</span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>

        <p className="text-xs text-[var(--color-text-secondary)]">
          {draft.baseRole === "trainer"
            ? "Instructor roles only ever see that instructor's own students."
            : "Branches, roles, gateway keys and erasing a student stay with the Super admin, so they are not listed here."}
        </p>
        {error ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" loading={saving} disabled={!draft.name.trim() || draft.permissions.length === 0}>
            {draft.id ? "Save role" : "Create role"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
