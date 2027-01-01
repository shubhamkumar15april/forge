"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import { BASE_ROLES, RoleEditor, type RoleDraft, type StaffRole } from "@/components/accounts/role-editor";
import { demoStaffRoles } from "@/demo/staff-roles";
import { useDemoStore } from "@/demo/demo-store";
import { PERMISSION_KEYS, rolePermissions } from "@/lib/access/permissions";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { roleLabel } from "@/lib/wording";

export default function RolesPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { state: demoState } = useDemoStore();
  const allowed = (demo ? demoState.activeRole : user?.role) === "owner";
  const [roles, setRoles] = useState<StaffRole[] | null>(demo ? demoStaffRoles : null);
  const [draft, setDraft] = useState<RoleDraft | null>(null);
  const [removing, setRemoving] = useState<StaffRole | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await apiFetch<{ items: StaffRole[] }>("/api/v1/roles");
    setRoles(data.items);
  }, [apiFetch]);

  useEffect(() => {
    if (demo || !authenticated || !allowed) return;
    let active = true;
    apiFetch<{ items: StaffRole[] }>("/api/v1/roles")
      .then(({ data }) => { if (active) setRoles(data.items); })
      .catch((err) => { if (active) setError(err instanceof ApiProblemError ? err.message : "Could not load the roles."); });
    return () => { active = false; };
  }, [allowed, apiFetch, authenticated, demo]);

  const run = async (work: () => Promise<void>, done: string) => {
    setSaving(true);
    setError(null);
    try {
      await work();
      setDraft(null);
      setNotice(done);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Could not save the role.");
    } finally {
      setSaving(false);
    }
  };

  const save = (next: RoleDraft) => run(async () => {
    const body = { name: next.name.trim(), description: next.description, baseRole: next.baseRole, permissions: next.permissions };
    if (demo) {
      setRoles((prev) => next.id
        ? (prev ?? []).map((role) => (role.id === next.id ? { ...role, ...body, version: role.version + 1 } : role))
        : [...(prev ?? []), { ...body, id: `demo-role-${(prev ?? []).length + 1}`, version: 1, peopleCount: 0 }]);
      return;
    }
    if (next.id) await apiFetch(`/api/v1/roles/${next.id}`, { method: "PUT", ifMatch: next.version, body });
    else await apiFetch("/api/v1/roles", { method: "POST", body });
    await load();
  }, next.id ? "Role saved. People who have it get the change straight away." : "Role created. Give it to someone from the Accounts page.");

  const remove = (role: StaffRole) => run(async () => {
    if (demo) setRoles((prev) => (prev ?? []).filter((item) => item.id !== role.id));
    else {
      await apiFetch(`/api/v1/roles/${role.id}`, { method: "DELETE", ifMatch: role.version });
      await load();
    }
  }, `${role.name} deleted.`);

  const edit = (next: RoleDraft) => {
    setError(null);
    setNotice(null);
    setDraft(next);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff roles"
        subtitle="Decide exactly what each kind of staff member can see and do"
        backHref={demo ? "/overview" : "/accounts"}
        backLabel={demo ? "Studio Desk" : "Accounts"}
        actions={allowed && !draft ? (
          <Button type="button" size="sm" onClick={() => edit({ name: "", description: null, baseRole: "reception", permissions: rolePermissions("reception") })}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New role
          </Button>
        ) : undefined}
      />
      {!allowed ? (
        <Card><p className="text-sm text-[var(--color-text-secondary)]">Only a Super admin can change staff roles.</p></Card>
      ) : (
        <>
          <Toast onClose={() => setNotice(null)}>{notice}</Toast>
          {!draft ? <Notice tone="error">{error}</Notice> : null}
          {draft ? (
            <RoleEditor key={draft.id ?? "new"} initial={draft} saving={saving} error={error} onSave={(next) => void save(next)} onCancel={() => setDraft(null)} />
          ) : (
            <>
              <Card className="space-y-1">
                <CardTitle>Your roles</CardTitle>
                {roles === null && !error ? <SkeletonRows label="Loading roles" rows={3} /> : null}
                {roles?.length === 0 ? (
                  <EmptyState
                    title="No custom roles yet"
                    description="Make one for an accountant, a second front desk, or an assistant instructor."
                  />
                ) : null}
                <ul className="divide-y divide-[var(--color-border)]">
                  {roles?.map((role) => (
                    <li key={role.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{role.name}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {role.description ? `${role.description} · ` : ""}Based on {roleLabel(role.baseRole)} · {role.permissions.length} of {PERMISSION_KEYS.length} allowed
                        </p>
                      </div>
                      <span className="text-xs text-[var(--color-text-secondary)] tabular-nums">{role.peopleCount} {role.peopleCount === 1 ? "person" : "people"}</span>
                      <div className="flex gap-1.5">
                        <Button type="button" size="sm" variant="secondary" onClick={() => edit(role)}>Edit</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => edit({ ...role, id: undefined, version: undefined, name: `${role.name} copy` })}>Copy</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={role.peopleCount > 0}
                          title={role.peopleCount > 0 ? "Give these people another role first" : undefined} onClick={() => setRemoving(role)}>Delete</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card className="space-y-1">
                <CardTitle>Built-in roles</CardTitle>
                <p className="text-xs text-[var(--color-text-secondary)]">These cannot be changed. Copy one to make your own version.</p>
                <ul className="divide-y divide-[var(--color-border)]">
                  <li className="flex items-center gap-4 py-3">
                    <div className="flex-1">
                      <p className="text-sm font-medium">{roleLabel("owner")}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">Everything, in every branch</p>
                    </div>
                  </li>
                  {BASE_ROLES.map((base) => (
                    <li key={base} className="flex items-center gap-4 py-3">
                      <div className="flex-1">
                        <p className="text-sm font-medium">{roleLabel(base)}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">{rolePermissions(base).length} of {PERMISSION_KEYS.length} allowed</p>
                      </div>
                      <Button type="button" size="sm" variant="ghost"
                        onClick={() => edit({ name: `${roleLabel(base)} (custom)`, description: null, baseRole: base, permissions: rolePermissions(base) })}>Copy</Button>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          )}
        </>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={`Delete ${removing?.name ?? "this role"}?`}
        description="Nobody has this role now."
        consequence="Deleting it cannot be undone."
        confirmLabel="Delete role"
        onConfirm={() => {
          const role = removing;
          setRemoving(null);
          if (role) void remove(role);
        }}
      />
    </div>
  );
}
