"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { EditableArea, EditModeSwitch, useEditMode } from "@/components/ui/edit-mode";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { FilterBar, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { Plus, Wrench } from "lucide-react";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { roleLabel } from "@/lib/wording";
import { can } from "@/lib/access/permissions";

interface AssetRow {
  id: string;
  assetTag: string;
  name: string;
  serialNumber: string | null;
  location: string;
  status: "in_service" | "out_of_service" | "retired";
  version: number;
}

interface MaintenanceRow {
  id: string;
  assetId: string;
  description: string;
  dueOn: string;
  status: "open" | "in_progress" | "done";
  assigneeUserId: string | null;
  overdue: boolean;
  version: number;
}

interface UserOption {
  id: string;
  displayName: string;
  role: string;
}

export default function AssetsPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const astView = prefs.views.assets;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const viewFilter = filterOverride ?? astView.defaultFilter;
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [tasks, setTasks] = useState<MaintenanceRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);

  const [assetTag, setAssetTag] = useState("");
  const [assetName, setAssetName] = useState("");
  const [location, setLocation] = useState("");
  const [serialNumber, setSerialNumber] = useState("");

  const [taskAssetId, setTaskAssetId] = useState("");
  const [taskDesc, setTaskDesc] = useState("");
  const [taskDueOn, setTaskDueOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [taskAssignee, setTaskAssignee] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [assetSheetOpen, setAssetSheetOpen] = useState(false);
  const [assetSheetError, setAssetSheetError] = useState<string | null>(null);
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [taskSheetError, setTaskSheetError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const editMode = useEditMode(false);

  const canManage = can(user, "equipment.manage");

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const [{ data: ast }, { data: mnt }] = await Promise.all([
        apiFetch<{ items: AssetRow[] }>("/api/v1/assets"),
        apiFetch<{ items: MaintenanceRow[] }>("/api/v1/maintenance"),
      ]);
      setAssets(ast.items);
      setTasks(mnt.items);
      if (ast.items[0] && !taskAssetId) setTaskAssetId(ast.items[0].id);
      if (canManage) {
        const { data: u } = await apiFetch<{ items: UserOption[] }>("/api/v1/users?limit=100").catch(() => ({
          data: { items: [] as UserOption[] },
        }));
        setUsers(u.items);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load assets.");
    }
  }, [apiFetch, authenticated, canManage, demo, taskAssetId]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: AssetRow[] }>("/api/v1/assets"),
      apiFetch<{ items: MaintenanceRow[] }>("/api/v1/maintenance"),
    ])
      .then(([{ data: ast }, { data: mnt }]) => {
        if (!active) return;
        setAssets(ast.items);
        setTasks(mnt.items);
        if (ast.items[0]) setTaskAssetId((prev) => prev || ast.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load assets.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    if (canManage) {
      void apiFetch<{ items: UserOption[] }>("/api/v1/users?limit=100")
        .then(({ data }) => {
          if (active) setUsers(data.items);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, canManage, demo]);

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setAssetSheetError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/assets", {
        method: "POST",
        body: {
          assetTag: assetTag.trim(),
          name: assetName.trim(),
          serialNumber: serialNumber.trim() || null,
          location: location.trim(),
          purchaseDate: null,
          warrantyUntil: null,
        },
      });
      setAssetTag("");
      setAssetName("");
      setSerialNumber("");
      setLocation("");
      setAssetSheetOpen(false);
      setToast("Asset registered.");
      await load();
    } catch (err) {
      setAssetSheetError(err instanceof ApiProblemError ? err.message : "Failed to create asset.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAssetStatus = async (a: AssetRow, nextStatus: AssetRow["status"]) => {
    setError(null);
    try {
      await apiFetch(`/api/v1/assets/${a.id}`, {
        method: "PATCH",
        ifMatch: a.version,
        body: { name: null, location: null, status: nextStatus },
      });
      setToast(`Asset ${a.assetTag} updated to ${nextStatus.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update asset.");
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskAssetId || submitting) return;
    setTaskSheetError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/maintenance", {
        method: "POST",
        body: {
          assetId: taskAssetId,
          description: taskDesc.trim(),
          dueOn: taskDueOn,
          assigneeUserId: taskAssignee || null,
        },
      });
      setTaskDesc("");
      setTaskSheetOpen(false);
      setToast("Maintenance task created.");
      await load();
    } catch (err) {
      setTaskSheetError(err instanceof ApiProblemError ? err.message : "Failed to create maintenance task.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateTaskStatus = async (t: MaintenanceRow, status: MaintenanceRow["status"]) => {
    setError(null);
    try {
      await apiFetch(`/api/v1/maintenance/${t.id}`, {
        method: "PATCH",
        ifMatch: t.version,
        body: { status, assigneeUserId: null },
      });
      setToast(`Maintenance task marked ${status.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to update maintenance task.");
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const filteredAssets = useMemo(() => {
    return assets.filter((a) => {
      if (viewFilter === "out_of_service" && a.status !== "out_of_service") return false;
      if (query && !`${a.assetTag} ${a.name} ${a.location}`.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [assets, query, viewFilter]);

  const displayedAssets = useMemo(() => filteredAssets.slice(0, astView.pageSize), [filteredAssets, astView.pageSize]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (viewFilter === "overdue_tasks" && !(t.overdue && t.status !== "done")) return false;
      if (query && !t.description.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [query, tasks, viewFilter]);

  const displayedTasks = useMemo(() => filteredTasks.slice(0, astView.pageSize), [astView.pageSize, filteredTasks]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Studio Equipment" subtitle="Sound systems, mirrors, flooring and props: service state and overdue maintenance" />
        <Card>
          <CardTitle>Assets &amp; Maintenance (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Equipment registry and maintenance tasks run in server mode.</p>
        </Card>
      </div>
    );
  }

  const showLocation = !astView.hiddenColumns.includes("location");
  const showStatus = !astView.hiddenColumns.includes("status");
  const showActions = canManage && editMode.on && !astView.hiddenColumns.includes("actions");
  const cellPad = astView.density === "compact" ? "py-1.5" : "py-2.5";
  const filtersActive = Boolean(query || viewFilter !== "all");
  const clearFilters = () => {
    setSearchQuery("");
    setFilterOverride("all");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Studio Equipment"
        subtitle="Sound systems, mirrors, flooring and props: service state and overdue maintenance"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <EditModeSwitch mode={editMode} label="Edit status" />
              <Button type="button" variant="secondary" onClick={() => { setTaskSheetError(null); setTaskSheetOpen(true); }}>
                <Wrench className="h-4 w-4" aria-hidden="true" />
                <span>Schedule maintenance</span>
              </Button>
              <Button type="button" onClick={() => { setAssetSheetError(null); setAssetSheetOpen(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Register asset</span>
              </Button>
            </div>
          ) : undefined
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="assets"
            title="Studio Equipment"
            columns={[
              { id: "location", label: "Location" },
              { id: "status", label: "Status" },
              { id: "actions", label: "Actions" },
            ]}
            filterOptions={[
              { value: "all", label: "All assets & tasks" },
              { value: "out_of_service", label: "Out-of-service equipment" },
              { value: "overdue_tasks", label: "Overdue tasks only" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search tag, name, location, task…"
          label="Search studio equipment"
        />
        <FilterSelect
          label="View"
          value={viewFilter}
          onChange={setFilterOverride}
         neutral="all">
          <option value="all">All assets &amp; tasks</option>
          <option value="out_of_service">Out-of-service equipment</option>
          <option value="overdue_tasks">Overdue tasks only</option>
        </FilterSelect>
      </FilterBar>

      <Card className="space-y-4">
        <CardTitle>Equipment Registry</CardTitle>
        {loading && assets.length === 0 ? (
          <SkeletonRows label="Loading equipment" rows={4} />
        ) : displayedAssets.length === 0 ? (
          <NoMatches
            what="equipment items"
            active={filtersActive}
            onClear={clearFilters}
            empty="No assets registered yet"
          />
        ) : (
          <TableRegion label="Equipment registry table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th>Equipment</th>
                  {showLocation ? <th>Location</th> : null}
                  {showStatus ? <th>Status</th> : null}
                  {showActions ? <th className="text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {displayedAssets.map((a) => (
                  <tr key={a.id} className="stack-row">
                    <td data-label="Tag" className={`${cellPad} font-mono text-xs`}>{a.assetTag}</td>
                    <td className={`cell-primary ${cellPad} font-medium`}>{a.name}</td>
                    {showLocation ? <td data-label="Location" className={`${cellPad} text-xs`}>{a.location || "—"}</td> : null}
                    {showStatus ? (
                      <td data-label="Status" className={cellPad}>
                        <StatusBadge
                          tone={a.status === "in_service" ? "active" : a.status === "out_of_service" ? "danger" : "neutral"}
                          label={a.status.replaceAll("_", " ")}
                        />
                      </td>
                    ) : null}
                    {showActions ? (
                      <td data-label="Actions" className={`${cellPad} sm:text-right`}>
                        <EditableArea mode={editMode} className="inline-flex flex-wrap justify-end gap-2">
                          {a.status !== "out_of_service" ? (
                            <Button type="button" size="sm" variant="danger" onClick={() => void handleToggleAssetStatus(a, "out_of_service")}>
                              Mark out of service
                            </Button>
                          ) : (
                            <Button type="button" size="sm" variant="secondary" onClick={() => void handleToggleAssetStatus(a, "in_service")}>
                              Return to service
                            </Button>
                          )}
                        </EditableArea>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        <ListFooter
          shown={displayedAssets.length}
          total={filteredAssets.length}
          hasMore={false}
          onMore={() => {}}
          label="Show more"
        />
      </Card>

      <Card className="space-y-4">
        <CardTitle>Maintenance Tasks</CardTitle>
        {loading && tasks.length === 0 ? (
          <SkeletonRows label="Loading maintenance tasks" rows={3} />
        ) : displayedTasks.length === 0 ? (
          <EmptyState
            title="No maintenance tasks match"
            description={filtersActive ? "Clear your filter to see all maintenance tasks." : "Schedule a maintenance check to track studio upkeep."}
          />
        ) : (
          <div className="space-y-2">
            {displayedTasks.map((t) => {
              const canUpdateTask = canManage || (can(user, "equipment.view") && t.assigneeUserId === user?.id);
              return (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] p-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{t.description}</p>
                      <StatusBadge tone={t.status === "done" ? "active" : t.overdue ? "danger" : "warning"} label={t.overdue ? "Overdue" : t.status.replaceAll("_", " ")} />
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)]">Due {t.dueOn}</p>
                  </div>
                  {canUpdateTask && t.status !== "done" ? (
                    <div className="flex flex-wrap gap-2">
                      {t.status === "open" ? (
                        <Button type="button" size="sm" variant="secondary" onClick={() => void handleUpdateTaskStatus(t, "in_progress")}>
                          Start
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" onClick={() => void handleUpdateTaskStatus(t, "done")}>
                        Mark done
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        <ListFooter
          shown={displayedTasks.length}
          total={filteredTasks.length}
          hasMore={false}
          onMore={() => {}}
          label="Show more"
        />
      </Card>

      {canManage ? (
        <>
          <FormSheet
            open={assetSheetOpen}
            onOpenChange={setAssetSheetOpen}
            title="Register asset"
            description="Draft stays saved if you close this panel."
            error={assetSheetError}
          >
            <form onSubmit={handleCreateAsset} className="space-y-3">
              <div>
                <label htmlFor="ast-tag" className="mb-1 block text-xs font-medium">
                  Asset tag (unique) <RequiredMark />
                </label>
                <input
                  id="ast-tag"
                  required
                  value={assetTag}
                  onChange={(e) => setAssetTag(e.target.value)}
                  className="field"
                />
              </div>
              <div>
                <label htmlFor="ast-name" className="mb-1 block text-xs font-medium">
                  Name <RequiredMark />
                </label>
                <input
                  id="ast-name"
                  required
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  className="field"
                />
              </div>
              <div>
                <label htmlFor="ast-loc" className="mb-1 block text-xs font-medium">
                  Location
                </label>
                <input
                  id="ast-loc"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="field"
                />
              </div>
              <div>
                <label htmlFor="ast-sn" className="mb-1 block text-xs font-medium">
                  Serial number
                </label>
                <input
                  id="ast-sn"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  className="field"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setAssetSheetOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={submitting}>
                  Register asset
                </Button>
              </div>
            </form>
          </FormSheet>

          <FormSheet
            open={taskSheetOpen}
            onOpenChange={setTaskSheetOpen}
            title="Schedule maintenance"
            description="Draft stays saved if you close this panel."
            error={taskSheetError}
          >
            <form onSubmit={handleCreateTask} className="space-y-3">
              <div>
                <label htmlFor="mnt-ast" className="mb-1 block text-xs font-medium">
                  Asset
                </label>
                <select
                  id="mnt-ast"
                  value={taskAssetId}
                  onChange={(e) => setTaskAssetId(e.target.value)}
                  className="field"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="mnt-desc" className="mb-1 block text-xs font-medium">
                  Description <RequiredMark />
                </label>
                <input
                  id="mnt-desc"
                  required
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  className="field"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mnt-due" className="mb-1 block text-xs font-medium">
                    Due date <RequiredMark />
                  </label>
                  <input
                    id="mnt-due"
                    type="date"
                    required
                    value={taskDueOn}
                    onChange={(e) => setTaskDueOn(e.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="mnt-asn" className="mb-1 block text-xs font-medium">
                    Assignee
                  </label>
                  <select
                    id="mnt-asn"
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                    className="field"
                  >
                    <option value="">Unassigned</option>
                    {users.filter((u) => u.role !== "member").map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({roleLabel(u.role)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {assets.length === 0 ? (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Register an equipment asset first to schedule maintenance tasks.
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setTaskSheetOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!taskAssetId} loading={submitting}>
                  Create task
                </Button>
              </div>
            </form>
          </FormSheet>
        </>
      ) : null}
    </div>
  );
}
