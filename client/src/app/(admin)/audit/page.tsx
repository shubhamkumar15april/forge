"use client";

import React, { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { SortableTh, useTableSort } from "@/components/ui/data-table-tools";
import { NoMatches } from "@/components/ui/empty-state";
import { FilterBar, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TableRegion } from "@/components/ui/table-region";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { cn } from "@/lib/utils";

interface AuditRow {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  metadataJson: string;
}

function renderMetadataEntries(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) return <span className="text-[var(--color-text-secondary)]">—</span>;
      return (
        <div className="flex flex-wrap gap-1.5">
          {entries.map(([k, v]) => (
            <span
              key={k}
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-xs text-[var(--color-text-secondary)]"
            >
              <span className="font-medium text-[var(--color-text-primary)]">{k}:</span> {String(v ?? "—")}
            </span>
          ))}
        </div>
      );
    }
  } catch {
    // fallback below
  }
  return <span className="font-mono text-xs text-[var(--color-text-secondary)]">{raw || "—"}</span>;
}

export default function AuditPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const audView = prefs.views.audit;
  const [items, setItems] = useState<AuditRow[]>([]);
  const [manualEntityFilter, setManualEntityFilter] = useState<string | null>(null);
  const entityFilter = manualEntityFilter ?? (audView.defaultFilter === "all" ? "" : audView.defaultFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const auditAccessors = useMemo(
    () => ({
      occurredAt: (row: AuditRow) => row.occurredAt,
      actorRole: (row: AuditRow) => row.actorRole,
      action: (row: AuditRow) => row.action,
      entity: (row: AuditRow) => `${row.entityType}:${row.entityId}`,
    }),
    [],
  );
  const { sort: auditSort, toggleSort: toggleAuditSort, sortedRows: sortedAudit } = useTableSort(items, auditAccessors);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = async (cursor?: string | null) => {
    try {
      const qs = new URLSearchParams();
      if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (cursor) qs.set("cursor", cursor);
      qs.set("limit", String(audView.pageSize));
      const { data } = await apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`);
      setItems((prev) => (cursor ? [...prev, ...data.items] : data.items));
      setNextCursor(data.nextCursor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load audit log.");
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (entityFilter.trim()) qs.set("entity", entityFilter.trim());
    if (debouncedSearch) qs.set("q", debouncedSearch);
    qs.set("limit", String(audView.pageSize));
    void apiFetch<{ items: AuditRow[]; nextCursor: string | null }>(`/api/v1/audit?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Audit log requires Super admin role.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, audView.pageSize, authenticated, debouncedSearch, demo, entityFilter]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Immutable Audit Log" subtitle="Metadata-only operational audit events (zero PII/health data)" />
        <Card>
          <CardTitle>Audit Log (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Append-only PostgreSQL audit logging is active in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const filtersActive = Boolean(entityFilter.trim() || searchQuery.trim());
  const clearFilters = () => {
    setManualEntityFilter("");
    setSearchQuery("");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Immutable Audit Log"
        subtitle="Metadata-only operational audit events (zero PII/health data)"
      />

      <Notice tone="error">{error}</Notice>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="audit"
            title="Audit Log"
            columns={[
              { id: "actor", label: "Actor role" },
              { id: "entity", label: "Entity reference" },
              { id: "metadata", label: "Metadata JSON" },
            ]}
            filterOptions={[
              { value: "all", label: "All entities" },
              { value: "branch", label: "branch" },
              { value: "user", label: "user" },
              { value: "member", label: "member" },
              { value: "membership", label: "membership" },
              { value: "payment", label: "payment" },
              { value: "refund", label: "refund" },
              { value: "invoice", label: "invoice" },
              { value: "attendance", label: "attendance" },
              { value: "booking", label: "booking" },
            ]}
            onApplyFilter={(f) => setManualEntityFilter(f === "all" ? "" : f)}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search action, entity ID, metadata…"
          label="Search audit events"
        />
        <FilterSelect
          label="Entity"
          value={entityFilter}
          onChange={setManualEntityFilter}
        >
          <option value="">All entities</option>
          <option value="branch">Branch</option>
          <option value="user">User</option>
          <option value="member">Student</option>
          <option value="membership">Enrolment</option>
          <option value="payment">Payment</option>
          <option value="refund">Refund</option>
          <option value="invoice">Invoice</option>
          <option value="attendance">Attendance</option>
          <option value="booking">Booking</option>
        </FilterSelect>
      </FilterBar>

      <Card className="print-document space-y-4">
        {loading && items.length === 0 ? (
          <SkeletonRows label="audit entries" rows={6} />
        ) : items.length === 0 ? (
          <NoMatches
            what="audit entries"
            active={filtersActive}
            onClear={clearFilters}
            empty="No audit entries yet"
            more={Boolean(nextCursor)}
          />
        ) : (
          <TableRegion label="Immutable audit log table" density={audView.density}>
            <table className="data-table w-full text-left text-xs sm:text-sm">
              <thead>
                <tr>
                  <SortableTh column="occurredAt" label="Occurred" sort={auditSort} onToggle={toggleAuditSort} className="col-sticky" />
                  {!audView.hiddenColumns.includes("actor") ? (
                    <SortableTh column="actorRole" label="Actor Role" sort={auditSort} onToggle={toggleAuditSort} />
                  ) : null}
                  <SortableTh column="action" label="Action" sort={auditSort} onToggle={toggleAuditSort} />
                  {!audView.hiddenColumns.includes("entity") ? (
                    <SortableTh column="entity" label="Entity" sort={auditSort} onToggle={toggleAuditSort} />
                  ) : null}
                  {!audView.hiddenColumns.includes("metadata") ? <th>Metadata</th> : null}
                </tr>
              </thead>
              <tbody>
                {sortedAudit.map((row) => {
                  const pad = audView.density === "compact" ? "py-1.5" : "py-2.5";
                  return (
                    <tr key={row.id} className="stack-row">
                      <td data-label="Occurred" className={cn("col-sticky font-mono text-xs whitespace-nowrap tabular-nums", pad)}>
                        {row.occurredAt.slice(0, 19).replace("T", " ")}
                      </td>
                      {!audView.hiddenColumns.includes("actor") ? (
                        <td data-label="Actor" className={cn("capitalize", pad)}>{row.actorRole}</td>
                      ) : null}
                      <td className={cn("cell-primary font-mono text-xs", pad)}>{row.action}</td>
                      {!audView.hiddenColumns.includes("entity") ? (
                        <td data-label="Entity" className={pad}>
                          {row.entityType}:{row.entityId.slice(0, 10)}
                        </td>
                      ) : null}
                      {!audView.hiddenColumns.includes("metadata") ? (
                        <td data-label="Metadata" className={pad}>{renderMetadataEntries(row.metadataJson)}</td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
        )}

        <ListFooter
          shown={items.length}
          hasMore={Boolean(nextCursor)}
          onMore={() => void load(nextCursor)}
          label="Load more"
        />
      </Card>
    </div>
  );
}
