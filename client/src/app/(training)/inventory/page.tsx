"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { NoMatches } from "@/components/ui/empty-state";
import { FilterBar, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonRows } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { ArrowLeftRight, Plus } from "lucide-react";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { can } from "@/lib/access/permissions";

interface InventoryRow {
  id: string;
  name: string;
  category: string;
  unit: string;
  reorderThreshold: number;
  supplier: string;
  unitCostMinor: number;
  currency: string;
  onHand: number;
  status: "ok" | "low" | "out";
}

export default function InventoryPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const invView = prefs.views.inventory;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const stockFilter = filterOverride ?? invView.defaultFilter;
  const [items, setItems] = useState<InventoryRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Gear");
  const [unit, setUnit] = useState("pcs");
  const [threshold, setThreshold] = useState(5);
  const [supplier, setSupplier] = useState("");
  const [unitCostMajor, setUnitCostMajor] = useState("250");

  const [selectedId, setSelectedId] = useState<string>("");
  const [delta, setDelta] = useState(5);
  const [reason, setReason] = useState("received");
  const [note, setNote] = useState("");
  const [itemSheetOpen, setItemSheetOpen] = useState(false);
  const [itemSheetError, setItemSheetError] = useState<string | null>(null);
  const [movSheetOpen, setMovSheetOpen] = useState(false);
  const [movSheetError, setMovSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(invView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(
        `/api/v1/inventory?${qs.toString()}`,
      );
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      if (data.items[0] && !selectedId) setSelectedId(data.items[0].id);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
    }
  }, [apiFetch, authenticated, debouncedSearch, demo, invView.pageSize, selectedId]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(invView.pageSize), cursor: nextCursor });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(
        `/api/v1/inventory?${qs.toString()}`,
      );
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more inventory.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ limit: String(invView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: InventoryRow[]; nextCursor?: string | null }>(`/api/v1/inventory?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        if (data.items[0]) setSelectedId((prev) => prev || data.items[0]!.id);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load inventory.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, invView.pageSize]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setItemSheetError(null);
    setSaving(true);
    try {
      await apiFetch("/api/v1/inventory", {
        method: "POST",
        body: {
          name: name.trim(),
          category: category.trim(),
          unit: unit.trim(),
          reorderThreshold: threshold,
          supplier: supplier.trim(),
          unitCostMinor: Math.round(Number(unitCostMajor) * 100),
        },
      });
      setName("");
      setSupplier("");
      setItemSheetOpen(false);
      setToast("Inventory item created.");
      await load();
    } catch (err) {
      setItemSheetError(err instanceof ApiProblemError ? err.message : "Failed to create item.");
    } finally {
      setSaving(false);
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || saving) return;
    setMovSheetError(null);
    setSaving(true);
    try {
      const { data } = await apiFetch<{ onHand: number; status: string }>(`/api/v1/inventory/${selectedId}/movements`, {
        method: "POST",
        body: { delta, reason, note: note.trim() || null },
      });
      setNote("");
      setMovSheetOpen(false);
      setToast(`Stock movement recorded (on hand: ${data.onHand}, status: ${data.status}).`);
      await load();
    } catch (err) {
      setMovSheetError(err instanceof ApiProblemError ? err.message : "Failed to record stock movement.");
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter((i) => {
      if (stockFilter === "low") return i.status === "low" || i.status === "out";
      if (stockFilter === "out") return i.status === "out";
      return true;
    });
  }, [items, stockFilter]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Costumes & Merchandise" subtitle="Append-only stock movements with row-locked non-negative balance" />
        <Card>
          <CardTitle>Inventory (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Row-locked stock movements run in server mode.</p>
        </Card>
      </div>
    );
  }

  const canManage = can(user, "inventory.manage");
  const showOnHand = !invView.hiddenColumns.includes("onHand");
  const showReorderAt = !invView.hiddenColumns.includes("reorderAt");
  const showUnitCost = !invView.hiddenColumns.includes("unitCost");
  const showStatus = !invView.hiddenColumns.includes("status");
  const cellPad = invView.density === "compact" ? "py-1.5" : "py-2.5";

  const filtersActive = Boolean(searchQuery.trim() || stockFilter !== "all");
  const clearFilters = () => {
    setSearchQuery("");
    setFilterOverride("all");
  };
  const lowCount = items.filter((i) => i.status === "low").length;
  const outCount = items.filter((i) => i.status === "out").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Costumes & Merchandise"
        subtitle="Append-only stock movements with row-locked non-negative balance"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => { setMovSheetError(null); setMovSheetOpen(true); }}>
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                <span>Record movement</span>
              </Button>
              <Button type="button" onClick={() => { setItemSheetError(null); setItemSheetOpen(true); }}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add item</span>
              </Button>
            </div>
          ) : undefined
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="stat-strip grid-cols-1 sm:grid-cols-3">
        <SummaryCard label="Loaded items" value={items.length} />
        <SummaryCard label="Low stock" value={lowCount} tone={lowCount > 0 ? "warning" : "neutral"} />
        <SummaryCard label="Out of stock" value={outCount} tone={outCount > 0 ? "danger" : "neutral"} />
      </div>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="inventory"
            title="Costumes & Merchandise"
            columns={[
              { id: "onHand", label: "On Hand" },
              { id: "reorderAt", label: "Reorder At" },
              { id: "unitCost", label: "Unit Cost" },
              { id: "status", label: "Status" },
            ]}
            filterOptions={[
              { value: "all", label: "All stock" },
              { value: "low", label: "Low & Out only" },
              { value: "out", label: "Out of stock" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search item, category, supplier…"
          label="Search stock items"
        />
        <FilterSelect
          label="Stock"
          value={stockFilter}
          onChange={setFilterOverride}
         neutral="all">
          <option value="all">All stock</option>
          <option value="low">Low &amp; Out only</option>
          <option value="out">Out of stock</option>
        </FilterSelect>
      </FilterBar>

      <Card className="space-y-4">
        <CardTitle>Stock Items</CardTitle>
        {loading && items.length === 0 ? (
          <SkeletonRows label="Loading inventory" rows={5} />
        ) : filteredItems.length === 0 ? (
          <NoMatches
            what="inventory items"
            active={filtersActive}
            onClear={clearFilters}
            empty="No inventory items yet"
            more={Boolean(nextCursor)}
          />
        ) : (
          <TableRegion label="Inventory stock items table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Item</th>
                  {showOnHand ? <th className="text-right">On Hand</th> : null}
                  {showReorderAt ? <th className="text-right">Reorder At</th> : null}
                  {showUnitCost ? <th className="text-right">Unit Cost</th> : null}
                  {showStatus ? <th>Status</th> : null}
                  {canManage ? <th className="text-right">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((i) => (
                  <tr key={i.id} className="stack-row">
                    <td className={`cell-primary ${cellPad}`}>
                      <p className="font-medium">{i.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">{i.category}</p>
                    </td>
                    {showOnHand ? (
                      <td data-label="On hand" className={`tabular-nums ${cellPad} font-semibold sm:text-right`}>
                        {i.onHand} {i.unit}
                      </td>
                    ) : null}
                    {showReorderAt ? (
                      <td data-label="Reorder at" className={`tabular-nums ${cellPad} sm:text-right`}>{i.reorderThreshold}</td>
                    ) : null}
                    {showUnitCost ? (
                      <td data-label="Unit cost" className={`tabular-nums ${cellPad} sm:text-right`}>
                        {formatMoneyMinor(i.unitCostMinor, i.currency)}
                      </td>
                    ) : null}
                    {showStatus ? (
                      <td data-label="Status" className={cellPad}>
                        <StatusBadge
                          tone={i.status === "ok" ? "active" : i.status === "low" ? "warning" : "danger"}
                          label={i.status.replace(/^./, (c) => c.toUpperCase())}
                        />
                      </td>
                    ) : null}
                    {canManage ? (
                      <td data-label="Actions" className={`${cellPad} sm:text-right`}>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setSelectedId(i.id);
                            setMovSheetError(null);
                            setMovSheetOpen(true);
                          }}
                        >
                          Adjust
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        <ListFooter
          shown={filteredItems.length}
          hasMore={Boolean(nextCursor)}
          loading={loadingMore}
          onMore={() => void loadMore()}
          label="Load more items"
        />
      </Card>

      {canManage ? (
        <>
          <FormSheet
            open={itemSheetOpen}
            onOpenChange={setItemSheetOpen}
            title="Add inventory item"
            description="Draft stays saved if you close this panel."
            error={itemSheetError}
          >
            <form onSubmit={handleCreateItem} className="space-y-3">
              <div>
                <label htmlFor="inv-name" className="mb-1 block text-xs font-medium">
                  Item name <RequiredMark />
                </label>
                <input
                  id="inv-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="field"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="inv-cat" className="mb-1 block text-xs font-medium">
                    Category
                  </label>
                  <input
                    id="inv-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="inv-unit" className="mb-1 block text-xs font-medium">
                    Unit
                  </label>
                  <input
                    id="inv-unit"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="field"
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="inv-thr" className="mb-1 block text-xs font-medium">
                    Reorder threshold
                  </label>
                  <WholeNumberInput
                    id="inv-thr"
                    value={String(threshold)}
                    onValueChange={(v) => setThreshold(v === "" ? 0 : Number(v))}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="inv-cost" className="mb-1 block text-xs font-medium">
                    Unit cost
                  </label>
                  <input
                    id="inv-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={unitCostMajor}
                    onChange={(e) => setUnitCostMajor(e.target.value)}
                    className="field tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="inv-sup" className="mb-1 block text-xs font-medium">
                  Supplier
                </label>
                <input
                  id="inv-sup"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  className="field"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setItemSheetOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  Create item
                </Button>
              </div>
            </form>
          </FormSheet>

          <FormSheet
            open={movSheetOpen}
            onOpenChange={setMovSheetOpen}
            title="Record stock movement"
            description="Draft stays saved if you close this panel."
            error={movSheetError}
          >
            <form onSubmit={handleMovement} className="space-y-3">
              <div>
                <label htmlFor="mov-item" className="mb-1 block text-xs font-medium">
                  Item
                </label>
                <select
                  id="mov-item"
                  value={selectedId}
                  onChange={(e) => setSelectedId(e.target.value)}
                  className="field"
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.onHand} {i.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mov-delta" className="mb-1 block text-xs font-medium">
                    Delta (+ receive / - issue) <RequiredMark />
                  </label>
                  <input
                    id="mov-delta"
                    type="number"
                    required
                    value={delta}
                    onChange={(e) => setDelta(Number(e.target.value))}
                    className="field tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="mov-reason" className="mb-1 block text-xs font-medium">
                    Reason
                  </label>
                  <select
                    id="mov-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="field"
                  >
                    <option value="received">Received</option>
                    <option value="issued">Issued</option>
                    <option value="damaged">Damaged</option>
                    <option value="count_adjustment">Count adjustment</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="mov-note" className="mb-1 block text-xs font-medium">
                  Note
                </label>
                <input
                  id="mov-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="field"
                />
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setMovSheetOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!selectedId} loading={saving}>
                  Record movement
                </Button>
              </div>
            </form>
          </FormSheet>
        </>
      ) : null}
    </div>
  );
}

