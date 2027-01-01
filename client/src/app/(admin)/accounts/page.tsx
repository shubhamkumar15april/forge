"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RoleAssignment } from "@/components/accounts/role-assignment";
import { roleLabel } from "@/lib/wording";
import { ACCESS_SECTIONS, ACCESS_SECTION_KEYS } from "@/lib/access/sections";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SortableTh, useTableSort } from "@/components/ui/data-table-tools";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { FilterBar, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";

interface UserRow {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  version: number;
  branchIds?: string[];
  sectionAccess?: string[] | null;
  staffRoles?: Record<string, { id: string; name: string }>;
  memberId?: string | null;
  studentName?: string | null;
}

interface SessionRow {
  id: string;
  sessionId: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  clientSummary: string | null;
}

export default function AccountsPage() {
  const demo = isDemoMode();
  const { user: currentUser, branchId, branches, apiFetch, authenticated } = useSession();
  const { prefs } = useCustomization();
  const accView = prefs.views.accounts;
  const [users, setUsers] = useState<UserRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [scopeOverride, setScopeOverride] = useState<boolean | null>(null);
  const scopeAll = scopeOverride ?? accView.defaultFilter === "all";
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("reception");
  const [studentId, setStudentId] = useState("");
  const [linkingUser, setLinkingUser] = useState<UserRow | null>(null);
  const [linkStudentId, setLinkStudentId] = useState("");
  const [savingLink, setSavingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [createBranchIds, setCreateBranchIds] = useState<string[]>([]);
  const [editingBranchUser, setEditingBranchUser] = useState<UserRow | null>(null);
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [editingSectionsUser, setEditingSectionsUser] = useState<UserRow | null>(null);
  const [editSections, setEditSections] = useState<string[] | null>(null);
  const [roleUser, setRoleUser] = useState<UserRow | null>(null);
  const [savingSections, setSavingSections] = useState(false);
  const [revealedPassword, setRevealedPassword] = useState<{ label: string; password: string } | null>(null);
  const [selectedSessionsUser, setSelectedSessionsUser] = useState<UserRow | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [savingBranches, setSavingBranches] = useState(false);
  const [busyUserActionId, setBusyUserActionId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { kind: "reset_password"; user: UserRow }
    | { kind: "toggle_status"; user: UserRow }
    | { kind: "revoke_session"; userId: string; sessionId: string }
    | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const branchNameById = React.useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches],
  );

  const userAccessors = useMemo(
    () => ({
      name: (u: UserRow) => u.displayName,
      role: (u: UserRow) => roleLabel(u.role),
      status: (u: UserRow) => u.status,
    }),
    [],
  );
  const { sort: userSort, toggleSort: toggleUserSort, sortedRows: sortedUsers } = useTableSort(users, userAccessors);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadUsers = useCallback(async (allBranches = scopeAll) => {
    if (demo || !authenticated) return;
    try {
      const qs = new URLSearchParams({ limit: String(accView.pageSize) });
      if (allBranches && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`);
      setUsers(data.items);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load accounts.");
    }
  }, [accView.pageSize, apiFetch, authenticated, currentUser, debouncedSearch, demo, scopeAll]);

  const loadMoreUsers = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(accView.pageSize), cursor: nextCursor });
      if (scopeAll && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`);
      setUsers((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more accounts.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (!demo && authenticated) {
      const qs = new URLSearchParams({ limit: String(accView.pageSize) });
      if (scopeAll && currentUser?.role === "owner") qs.set("scope", "all");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      void apiFetch<{ items: UserRow[]; nextCursor?: string | null }>(`/api/v1/users?${qs.toString()}`)
        .then(({ data }) => {
          if (!active) return;
          setUsers(data.items);
          setNextCursor(data.nextCursor ?? null);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [accView.pageSize, apiFetch, authenticated, currentUser?.role, debouncedSearch, demo, scopeAll]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingCreate) return;
    setCreateError(null);
    setRevealedPassword(null);
    setSubmittingCreate(true);
    try {
      // The student search covers this branch, and a student's login works only in the student's own branch.
      const assignedIds = role !== "member" && createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : undefined);
      const { data } = await apiFetch<{ user: UserRow; temporaryPassword: string }>("/api/v1/users", {
        method: "POST",
        body: {
          email: email.trim(),
          displayName: displayName.trim(),
          role,
          memberId: role === "member" ? studentId : null,
          trainerId: null,
          branchIds: assignedIds,
        },
      });
      setRevealedPassword({ label: `${email.trim()} (${roleLabel(role)})`, password: data.temporaryPassword });
      setEmail("");
      setDisplayName("");
      setStudentId("");
      setCreateBranchIds([]);
      setCreateOpen(false);
      setToast("Account created. Copy the temporary password shown above.");
      await loadUsers();
    } catch (err) {
      setCreateError(err instanceof ApiProblemError ? err.message : "Failed to create account.");
    } finally {
      setSubmittingCreate(false);
    }
  };

  // The panel opens below a long table, so move there.
  const linkingId = linkingUser?.id;
  useEffect(() => {
    if (linkingId) document.getElementById("link-student")?.focus();
  }, [linkingId]);

  /** Fills in the student's own name and email, so the desk only has to check them. */
  const handlePickStudent = (id: string) => {
    setStudentId(id);
    if (!id) return;
    void apiFetch<{ firstName: string; lastName: string; email: string | null }>(`/api/v1/members/${encodeURIComponent(id)}`)
      .then(({ data }) => {
        setDisplayName(`${data.firstName} ${data.lastName}`.trim());
        setEmail(data.email ?? "");
      })
      .catch(() => {});
  };

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingUser || !linkStudentId || savingLink) return;
    setLinkError(null);
    setSavingLink(true);
    try {
      await apiFetch(`/api/v1/users/${linkingUser.id}`, {
        method: "PATCH",
        ifMatch: linkingUser.version,
        body: { displayName: null, role: null, memberId: linkStudentId },
      });
      setLinkingUser(null);
      await loadUsers();
    } catch (err) {
      setLinkError(err instanceof ApiProblemError ? err.message : "Failed to link the student.");
    } finally {
      setSavingLink(false);
    }
  };

  const handleSaveUserBranches = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranchUser || editBranchIds.length === 0 || savingBranches) return;
    setError(null);
    setSavingBranches(true);
    try {
      await apiFetch(`/api/v1/users/${editingBranchUser.id}/branches`, {
        method: "PUT",
        ifMatch: editingBranchUser.version,
        body: { branchIds: editBranchIds },
      });
      setEditingBranchUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update branch access.");
    } finally {
      setSavingBranches(false);
    }
  };

  const handleSaveUserSections = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSectionsUser || savingSections) return;
    setError(null);
    setSavingSections(true);
    try {
      await apiFetch(`/api/v1/users/${editingSectionsUser.id}/sections`, {
        method: "PUT",
        ifMatch: editingSectionsUser.version,
        body: { sections: editSections },
      });
      setEditingSectionsUser(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update section access.");
    } finally {
      setSavingSections(false);
    }
  };

  const handleToggleStatus = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    const endpoint = u.status === "active" ? `/api/v1/users/${u.id}/disable` : `/api/v1/users/${u.id}/enable`;
    try {
      await apiFetch(endpoint, { method: "POST" });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update account status.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleResetPassword = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      const { data } = await apiFetch<{ temporaryPassword: string }>(`/api/v1/users/${u.id}/reset-password`, {
        method: "POST",
      });
      setRevealedPassword({ label: `Password reset for ${u.displayName}`, password: data.temporaryPassword });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to reset password.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleLoadSessions = async (u: UserRow) => {
    setError(null);
    setBusyUserActionId(u.id);
    try {
      const { data } = await apiFetch<{ items: SessionRow[] }>(`/api/v1/users/${u.id}/sessions`);
      setSelectedSessionsUser(u);
      setSessions(data.items);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load user sessions.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  const handleRevokeSession = async (userId: string, sessionId: string) => {
    setError(null);
    setBusyUserActionId(sessionId);
    try {
      await apiFetch(`/api/v1/users/${userId}/sessions/${sessionId}/revoke`, { method: "POST" });
      if (selectedSessionsUser) await handleLoadSessions(selectedSessionsUser);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to revoke session.");
    } finally {
      setBusyUserActionId(null);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Accounts & Roles" subtitle="Create logins for staff and students, manage roles, and sign people out" />
        <Card>
          <CardTitle>Staff Accounts</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            User credential and session management is available in server mode. Use the demo banner role switcher to test roles.
          </p>
        </Card>
      </div>
    );
  }

  const showRole = !accView.hiddenColumns.includes("role");
  const showBranches = !accView.hiddenColumns.includes("branches");
  const showStatus = !accView.hiddenColumns.includes("status");
  const showActions = !accView.hiddenColumns.includes("actions");
  const cellPad = accView.density === "compact" ? "py-1.5" : "py-2.5";
  const displayedUsers = users;

  const filtersActive = Boolean(searchQuery.trim());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Accounts & Roles"
        subtitle="Create logins for staff and students, manage roles, and sign people out"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {currentUser?.role === "owner" ? (
              <Button asChild variant="secondary" size="sm">
                <Link href="/accounts/roles">Staff roles</Link>
              </Button>
            ) : null}
            <Button type="button" onClick={() => { setCreateError(null); setCreateOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create login</span>
            </Button>
          </div>
        }
      />

      {revealedPassword ? (
        <div role="status" className="rounded-lg border border-[var(--color-info)]/40 bg-[var(--color-info-bg)] p-4 text-sm text-[var(--color-info-text)]">
          <p className="font-semibold">One-time temporary password ({revealedPassword.label})</p>
          <p className="mt-1 font-mono text-base font-bold text-[var(--color-text-primary)]">{revealedPassword.password}</p>
          <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
            Share securely once. The user must change it immediately upon sign-in.
          </p>
        </div>
      ) : null}

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <FilterBar
        active={filtersActive}
        onClear={() => setSearchQuery("")}
        view={
          <ViewCustomizer
            sectionKey="accounts"
            title="Staff Accounts"
            columns={[
              { id: "role", label: "Role" },
              { id: "branches", label: "Branches" },
              { id: "status", label: "Status" },
              { id: "actions", label: "Actions" },
            ]}
            filterOptions={
              currentUser?.role === "owner" && branches.length > 1
                ? [
                    { value: "branch", label: "Current branch" },
                    { value: "all", label: "All branches" },
                  ]
                : undefined
            }
            onApplyFilter={(val) => setScopeOverride(val === "all")}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search name or email…"
          label="Search accounts by name or email"
        />
        {currentUser?.role === "owner" && branches.length > 1 ? (
          <SegmentedControl
            label="Account scope"
            value={scopeAll ? "all" : "branch"}
            onChange={(next) => setScopeOverride(next === "all")}
            options={[
              { value: "branch", label: "Current branch" },
              { value: "all", label: "All branches" },
            ]}
          />
        ) : null}
      </FilterBar>

      <Card className="space-y-4">
        <div>
          <CardTitle>{scopeAll ? "All organization users" : "Branch users"}</CardTitle>
          <p className="text-xs text-[var(--color-text-secondary)]">Showing {users.length} account(s)</p>
        </div>
        {loading && users.length === 0 ? (
          <SkeletonRows label="staff and student accounts" rows={6} avatar />
        ) : displayedUsers.length === 0 ? (
          <NoMatches
            what="accounts"
            active={filtersActive}
            onClear={() => setSearchQuery("")}
            empty="No staff or student accounts found"
            more={Boolean(nextCursor)}
          />
        ) : (
          <TableRegion label="Staff accounts table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <SortableTh column="name" label="User" sort={userSort} onToggle={toggleUserSort} className="col-sticky" />
                  {showRole ? (
                    <SortableTh column="role" label="Role" sort={userSort} onToggle={toggleUserSort} />
                  ) : null}
                  {showBranches ? <th>Branches</th> : null}
                  {showStatus ? (
                    <SortableTh column="status" label="Status" sort={userSort} onToggle={toggleUserSort} />
                  ) : null}
                  {showActions ? <th className="text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {sortedUsers.map((u) => (
                  <tr key={u.id} className="stack-row">
                    <td className={`cell-primary col-sticky ${cellPad}`}>
                      <div className="flex items-center gap-2.5">
                        <Avatar name={u.displayName} />
                        <div className="min-w-0">
                          <p className="font-medium">{u.displayName}</p>
                          <p className="text-xs text-[var(--color-text-secondary)]">{u.email}</p>
                          {u.role !== "member" ? null : u.memberId ? (
                            <p className="text-xs text-[var(--color-text-secondary)]">Student: {u.studentName ?? "linked"}</p>
                          ) : (
                            <p className="text-xs font-medium text-[var(--color-danger-text)]">Not linked to a student, so it cannot open the app</p>
                          )}
                        </div>
                      </div>
                    </td>
                    {showRole ? (
                      <td data-label="Role" className={cellPad}>
                        <p>{roleLabel(u.role)}</p>
                        {Object.entries(u.staffRoles ?? {}).map(([id, custom]) => (
                          <p key={id} className="text-xs text-[var(--color-accent-text)]">
                            {custom.name}{branches.length > 1 ? ` · ${branchNameById.get(id) ?? id}` : ""}
                          </p>
                        ))}
                      </td>
                    ) : null}
                    {showBranches ? (
                      <td data-label="Branches" className={cellPad}>
                        <div className="flex flex-wrap gap-1">
                          {(u.branchIds ?? (branchId ? [branchId] : [])).map((bid) => (
                            <span
                              key={bid}
                              className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]"
                            >
                              {branchNameById.get(bid) ?? bid}
                            </span>
                          ))}
                        </div>
                      </td>
                    ) : null}
                    {showStatus ? (
                      <td data-label="Status" className={cellPad}>
                        <StatusBadge tone={u.status === "active" ? "active" : "danger"} label={u.status} />
                      </td>
                    ) : null}
                    {showActions ? (
                      <td data-label="Actions" className={`${cellPad} sm:text-right`}>
                        <div className="flex flex-wrap gap-2 sm:justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={busyUserActionId === u.id}
                            onClick={() => setPendingAction({ kind: "reset_password", user: u })}
                          >
                            Reset password
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={busyUserActionId === u.id}
                            onClick={() => setPendingAction({ kind: "toggle_status", user: u })}
                          >
                            {u.status === "active" ? "Disable" : "Enable"}
                          </Button>
                          {u.role === "member" && branchId && (u.branchIds ?? [branchId]).includes(branchId) ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={u.memberId ? "secondary" : "primary"}
                              onClick={() => {
                                setLinkingUser(u);
                                setLinkStudentId(u.memberId ?? "");
                                setLinkError(null);
                              }}
                            >
                              {u.memberId ? "Change student" : "Link student"}
                            </Button>
                          ) : null}
                          {currentUser?.role === "owner" ? (
                            <>
                              {branches.length > 1 && u.role !== "member" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setEditingBranchUser(u);
                                    setEditBranchIds(u.branchIds ?? (branchId ? [branchId] : []));
                                  }}
                                >
                                  Branches
                                </Button>
                              ) : null}
                              {u.role !== "owner" && u.role !== "member" ? (
                                <Button type="button" size="sm" variant="secondary" onClick={() => setRoleUser(u)}>Role</Button>
                              ) : null}
                              {u.role !== "owner" && u.role !== "member" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setEditingSectionsUser(u);
                                    setEditSections(u.sectionAccess ?? null);
                                  }}
                                >
                                  Sections
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                allowOffline
                                loading={busyUserActionId === u.id}
                                onClick={() => void handleLoadSessions(u)}
                              >
                                Sessions
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        <ListFooter
          shown={displayedUsers.length}
          hasMore={Boolean(nextCursor)}
          loading={loadingMore}
          onMore={() => void loadMoreUsers()}
          label="Load more users"
        />
      </Card>

      <FormSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Create account"
        description="Draft stays saved if you close this panel."
        error={createError}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="acc-role" className="mb-1 block text-xs font-medium">
              Role
            </label>
            <select
              id="acc-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="field"
            >
              {currentUser?.role === "owner" ? <option value="owner">{roleLabel("owner")}</option> : null}
              {currentUser?.role === "owner" ? <option value="manager">{roleLabel("manager")}</option> : null}
              <option value="reception">{roleLabel("reception")}</option>
              <option value="trainer">{roleLabel("trainer")}</option>
              <option value="member">{roleLabel("member")}</option>
            </select>
          </div>
          {role === "member" ? (
            <MemberCombobox
              id="acc-student"
              label="Student (required)"
              required
              value={studentId}
              onChange={handlePickStudent}
              helperText="Pick who this login is for. Add the student on the Students page first if they are not listed."
            />
          ) : null}
          <div>
            <label htmlFor="acc-name" className="mb-1 block text-xs font-medium">
              Display name <RequiredMark />
            </label>
            <input
              id="acc-name"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="acc-email" className="mb-1 block text-xs font-medium">
              Email <RequiredMark />
            </label>
            <input
              id="acc-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field"
            />
          </div>
          {currentUser?.role === "owner" && branches.length > 0 && role !== "member" ? (
            <div>
              <p className="mb-1.5 text-xs font-medium">Branch access</p>
              <div className="space-y-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                {branches.map((b) => {
                  const effectiveIds = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
                  const checked = effectiveIds.includes(b.id);
                  const isLastSelected = checked && effectiveIds.length === 1;
                  return (
                    <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isLastSelected}
                        onChange={(e) => {
                          const base = createBranchIds.length > 0 ? createBranchIds : (branchId ? [branchId] : []);
                          if (e.target.checked) {
                            setCreateBranchIds(Array.from(new Set([...base, b.id])));
                          } else {
                            const next = base.filter((id) => id !== b.id);
                            if (next.length > 0) setCreateBranchIds(next);
                          }
                        }}
                      />
                      <span>{b.name}</span>
                      {isLastSelected ? (
                        <span className="text-xs text-[var(--color-text-secondary)]">(at least 1 required)</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submittingCreate}>
              Create login
            </Button>
          </div>
        </form>
      </FormSheet>

      <FormSheet
        open={Boolean(linkingUser)}
        onOpenChange={(open) => { if (!open) setLinkingUser(null); }}
        title={linkingUser ? `Which student uses ${linkingUser.email}?` : "Link student"}
        error={linkError}
      >
        {linkingUser ? (
          <form onSubmit={handleSaveLink} className="space-y-3">
            <MemberCombobox
              id="link-student"
              label="Student"
              required
              value={linkStudentId}
              onChange={(id) => setLinkStudentId(id)}
              helperText="Saving signs this login out everywhere. The email and password stay the same."
            />
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setLinkingUser(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingLink} disabled={!linkStudentId || linkStudentId === linkingUser.memberId}>
                Save student
              </Button>
            </div>
          </form>
        ) : null}
      </FormSheet>

      <FormSheet
        open={Boolean(editingBranchUser)}
        onOpenChange={(open) => { if (!open) setEditingBranchUser(null); }}
        title={editingBranchUser ? `Assign branches for ${editingBranchUser.displayName}` : "Assign branches"}
      >
        {editingBranchUser ? (
          <form onSubmit={handleSaveUserBranches} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {branches.map((b) => {
                const checked = editBranchIds.includes(b.id);
                return (
                  <label
                    key={b.id}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                      checked
                        ? "border-[var(--color-accent)]/40 bg-[var(--color-accent)]/10 text-[var(--color-text-primary)]"
                        : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={checked && editBranchIds.length <= 1}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setEditBranchIds((prev) => Array.from(new Set([...prev, b.id])));
                        } else {
                          setEditBranchIds((prev) => (prev.length > 1 ? prev.filter((id) => id !== b.id) : prev));
                        }
                      }}
                    />
                    <span>{b.name}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-[var(--color-text-secondary)]">
              At least one branch must remain assigned per account.
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditingBranchUser(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingBranches}>Save branch access</Button>
            </div>
          </form>
        ) : null}
      </FormSheet>

      {roleUser ? <RoleAssignment key={roleUser.id} user={roleUser} onSaved={() => loadUsers()} onClose={() => setRoleUser(null)} /> : null}

      <FormSheet
        open={Boolean(editingSectionsUser)}
        onOpenChange={(open) => { if (!open) setEditingSectionsUser(null); }}
        title={editingSectionsUser ? `What ${editingSectionsUser.displayName} can see` : "Section access"}
      >
        {editingSectionsUser ? (
          <form onSubmit={handleSaveUserSections} className="space-y-3">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editSections === null}
                onChange={(e) => setEditSections(e.target.checked ? null : [...ACCESS_SECTION_KEYS])}
              />
              <span>Use the standard access for the {roleLabel(editingSectionsUser.role)} role</span>
            </label>
            {editSections !== null ? (
              <div className="grid gap-2">
                {ACCESS_SECTIONS.map((section) => {
                  const checked = editSections.includes(section.key);
                  return (
                    <label
                      key={section.key}
                      className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                        checked
                          ? "border-[var(--color-accent)]/40 bg-[var(--color-accent)]/10 text-[var(--color-text-primary)]"
                          : "border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={checked}
                        onChange={(e) =>
                          setEditSections((prev) => {
                            const current = prev ?? [];
                            return e.target.checked
                              ? Array.from(new Set([...current, section.key]))
                              : current.filter((key) => key !== section.key);
                          })
                        }
                      />
                      <span>
                        <span className="block font-medium">{section.label}</span>
                        <span className="block text-xs text-[var(--color-text-secondary)]">{section.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : null}
            <p className="text-xs text-[var(--color-text-secondary)]">
              Sections narrow what this person can open; they never grant more than their role allows. A custom role replaces them. Branch access is set with
              the Branches button, and each branch&apos;s data stays separate. Super admins (owners) always see everything.
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditingSectionsUser(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingSections}>Save section access</Button>
            </div>
          </form>
        ) : null}
      </FormSheet>

      <FormSheet
        open={Boolean(selectedSessionsUser)}
        onOpenChange={(open) => { if (!open) setSelectedSessionsUser(null); }}
        title={selectedSessionsUser ? `Active sessions for ${selectedSessionsUser.displayName}` : "Active sessions"}
      >
        {sessions.length === 0 ? (
          <EmptyState title="No active sessions" />
        ) : (
          <TableRegion label="User active sessions">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Prefix</th>
                  <th>Last seen</th>
                  <th>Client</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="stack-row">
                    <td data-label="Prefix" className="cell-primary py-2 font-mono text-xs">{s.id}</td>
                    <td data-label="Last seen" className="py-2 text-xs tabular-nums">{s.lastSeenAt.slice(0, 19).replace("T", " ")}</td>
                    <td data-label="Client" className="py-2 text-xs">{s.clientSummary ?? "Browser"}</td>
                    <td data-label="Action" className="py-2 sm:text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        loading={busyUserActionId === s.sessionId}
                        onClick={() =>
                          selectedSessionsUser
                            ? setPendingAction({
                                kind: "revoke_session",
                                userId: selectedSessionsUser.id,
                                sessionId: s.sessionId,
                              })
                            : undefined
                        }
                      >
                        Revoke
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </FormSheet>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={
          pendingAction?.kind === "reset_password"
            ? "Reset account password"
            : pendingAction?.kind === "toggle_status"
              ? `${pendingAction.user.status === "active" ? "Disable" : "Enable"} account`
              : "Revoke active session"
        }
        description={
          pendingAction?.kind === "reset_password"
            ? `Generates a new temporary password for ${pendingAction.user.displayName} and forces password rotation on next login.`
            : pendingAction?.kind === "toggle_status"
              ? pendingAction.user.status === "active"
                ? `Immediately signs out ${pendingAction.user.displayName} and blocks login access until re-enabled.`
                : `Restores login access for ${pendingAction.user.displayName}.`
              : "Immediately signs out this browser/device session."
        }
        consequence={
          pendingAction?.kind === "reset_password"
            ? `Account: ${pendingAction.user.email} · Existing active sessions will be revoked.`
            : pendingAction?.kind === "toggle_status"
              ? `Account: ${pendingAction.user.email} (${roleLabel(pendingAction.user.role)})`
              : `Session prefix: ${pendingAction?.kind === "revoke_session" ? pendingAction.sessionId.slice(0, 8) : ""}`
        }
        confirmLabel={
          pendingAction?.kind === "reset_password"
            ? "Generate temporary password"
            : pendingAction?.kind === "toggle_status"
              ? pendingAction.user.status === "active"
                ? "Disable account"
                : "Enable account"
              : "Revoke session"
        }
        destructive={pendingAction?.kind !== "toggle_status" || pendingAction.user.status === "active"}
        onConfirm={async () => {
          if (!pendingAction) return;
          const act = pendingAction;
          setPendingAction(null);
          if (act.kind === "reset_password") await handleResetPassword(act.user);
          else if (act.kind === "toggle_status") await handleToggleStatus(act.user);
          else await handleRevokeSession(act.userId, act.sessionId);
        }}
      />
    </div>
  );
}
