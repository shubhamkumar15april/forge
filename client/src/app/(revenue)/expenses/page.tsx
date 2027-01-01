"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
import { Plus } from "lucide-react";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";

interface ExpenseRow {
  id: string;
  category: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  supplier: string;
  reference: string | null;
  reversesExpenseId: string | null;
  reversalReason: string | null;
}

export default function ExpensesPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const expView = prefs.views.expenses;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const entryFilter = filterOverride ?? expView.defaultFilter;
  const [items, setItems] = useState<ExpenseRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [netTotalMinor, setNetTotalMinor] = useState(0);
  const [category, setCategory] = useState("Utilities");
  const [amountMajor, setAmountMajor] = useState("500");
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [supplier, setSupplier] = useState("");
  const [reference, setReference] = useState("");
  const [voidTarget, setVoidTarget] = useState<ExpenseRow | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(expView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: ExpenseRow[]; netTotalMinor: number; nextCursor?: string | null }>(
        `/api/v1/expenses?${qs.toString()}`,
      );
      setItems(data.items);
      setNextCursor(data.nextCursor ?? null);
      setNetTotalMinor(data.netTotalMinor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
    }
  }, [apiFetch, authenticated, debouncedSearch, demo, expView.pageSize]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(expView.pageSize), cursor: nextCursor });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: ExpenseRow[]; nextCursor?: string | null }>(
        `/api/v1/expenses?${qs.toString()}`,
      );
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more expenses.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ limit: String(expView.pageSize) });
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: ExpenseRow[]; netTotalMinor: number; nextCursor?: string | null }>(
      `/api/v1/expenses?${qs.toString()}`,
    )
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor ?? null);
        setNetTotalMinor(data.netTotalMinor);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load expenses.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, expView.pageSize]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setSheetError(null);
    setCreating(true);
    try {
      await apiFetch("/api/v1/expenses", {
        method: "POST",
        body: {
          category,
          amountMinor: Math.round(Number(amountMajor) * 100),
          expenseDate: expenseDate || null,
          supplier: supplier.trim(),
          reference: reference.trim() || null,
        },
      });
      setSupplier("");
      setReference("");
      setSheetOpen(false);
      setToast("Expense recorded.");
      await load();
    } catch (err) {
      setSheetError(err instanceof ApiProblemError ? err.message : "Failed to record expense.");
    } finally {
      setCreating(false);
    }
  };

  const handleVoid = async () => {
    if (!voidTarget) return;
    if (!voidReason.trim()) {
      setVoidError("Please enter a reversal reason before voiding.");
      return;
    }
    setError(null);
    setVoidError(null);
    try {
      await apiFetch(`/api/v1/expenses/${voidTarget.id}/void`, {
        method: "POST",
        body: { reason: voidReason.trim() },
      });
      setVoidTarget(null);
      setVoidReason("");
      setToast("Negative reversal entry recorded.");
      await load();
    } catch (err) {
      setVoidError(err instanceof ApiProblemError ? err.message : "Failed to void expense.");
    }
  };

  const reversedIds = useMemo(
    () => new Set(items.map((x) => x.reversesExpenseId).filter(Boolean)),
    [items],
  );
  const filteredItems = useMemo(() => {
    return items.filter((e) => {
      if (entryFilter === "active") return e.reversesExpenseId === null && !reversedIds.has(e.id);
      if (entryFilter === "reversals") return e.reversesExpenseId !== null || reversedIds.has(e.id);
      return true;
    });
  }, [entryFilter, items, reversedIds]);

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Expenses" subtitle="Append-only expense ledger" />
        <Card>
          <CardTitle>Expenses (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Append-only expense tracking and reversals run in server mode.</p>
        </Card>
      </div>
    );
  }

  const currency = items[0]?.currency ?? "INR";
  const showDate = !expView.hiddenColumns.includes("date");
  const showAmount = !expView.hiddenColumns.includes("amount");
  const showAction = !expView.hiddenColumns.includes("action");
  const cellPad = expView.density === "compact" ? "py-1.5" : "py-2.5";

  const filtersActive = Boolean(searchQuery.trim() || entryFilter !== "all");
  const clearFilters = () => {
    setSearchQuery("");
    setFilterOverride("all");
  };
  const reversalCount = items.filter((e) => e.reversesExpenseId !== null || reversedIds.has(e.id)).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        subtitle="Append-only expense ledger"
        actions={
          <Button type="button" onClick={() => { setSheetError(null); setSheetOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Record expense</span>
          </Button>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="stat-strip grid-cols-1 sm:grid-cols-3">
        <SummaryCard label="Net total" value={formatMoneyMinor(netTotalMinor, currency)} />
        <SummaryCard label="Loaded entries" value={items.length} />
        <SummaryCard label="Reversals" value={reversalCount} tone={reversalCount > 0 ? "warning" : "neutral"} />
      </div>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="expenses"
            title="Expenses"
            columns={[
              { id: "date", label: "Date" },
              { id: "amount", label: "Amount" },
              { id: "action", label: "Action" },
            ]}
            filterOptions={[
              { value: "all", label: "All entries" },
              { value: "active", label: "Active only" },
              { value: "reversals", label: "Reversals only" },
            ]}
            onApplyFilter={setFilterOverride}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search supplier, category, ref…"
          label="Search expenses"
        />
        <FilterSelect
          label="Entries"
          value={entryFilter}
          onChange={setFilterOverride}
         neutral="all">
          <option value="all">All entries</option>
          <option value="active">Active only</option>
          <option value="reversals">Reversals only</option>
        </FilterSelect>
      </FilterBar>

      <Card className="space-y-4">
        <CardTitle>Expense Entries</CardTitle>
        {loading && items.length === 0 ? (
          <SkeletonRows label="Loading expenses" rows={5} />
        ) : filteredItems.length === 0 ? (
          <NoMatches
            what="expenses"
            active={filtersActive}
            onClear={clearFilters}
            empty="No expenses recorded yet"
            more={Boolean(nextCursor)}
          />
        ) : (
          <TableRegion label="Expense entries table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  {showDate ? <th>Date</th> : null}
                  <th>Category / Supplier</th>
                  {showAmount ? <th className="text-right">Amount</th> : null}
                  {showAction ? <th className="text-right">Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((e) => {
                  const isRev = e.reversesExpenseId !== null;
                  const alreadyReversed = reversedIds.has(e.id);
                  return (
                    <tr key={e.id} className="stack-row">
                      {showDate ? (
                        <td data-label="Date" className={`${cellPad} font-mono text-xs whitespace-nowrap tabular-nums`}>
                          {e.expenseDate}
                        </td>
                      ) : null}
                      <td className={`cell-primary ${cellPad}`}>
                        <p className="font-medium">{e.category} · {e.supplier}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {isRev ? `Reversal: ${e.reversalReason}` : e.reference ?? "No ref"}
                        </p>
                      </td>
                      {showAmount ? (
                        <td data-label="Amount" className={`tabular-nums ${cellPad} font-semibold sm:text-right`}>
                          {formatMoneyMinor(e.amountMinor, e.currency)}
                        </td>
                      ) : null}
                      {showAction ? (
                        <td data-label="Action" className={`${cellPad} sm:text-right`}>
                          {isRev ? (
                            <StatusBadge tone="danger" label="Reversal" />
                          ) : alreadyReversed ? (
                            <StatusBadge tone="neutral" label="Reversed" />
                          ) : (
                            <Button type="button" size="sm" variant="danger" onClick={() => setVoidTarget(e)}>
                              Void
                            </Button>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
        )}
        <ListFooter
          shown={filteredItems.length}
          hasMore={Boolean(nextCursor)}
          loading={loadingMore}
          onMore={() => void loadMore()}
          label="Load more expenses"
        />
      </Card>

      <FormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="Record expense"
        description="Draft stays saved if you close this panel."
        error={sheetError}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="exp-cat" className="mb-1 block text-xs font-medium">
              Category
            </label>
            <select
              id="exp-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="field"
            >
              <option value="Utilities">Utilities</option>
              <option value="Rent">Rent</option>
              <option value="Equipment">Equipment</option>
              <option value="Supplies">Supplies</option>
              <option value="Staff">Staff</option>
            </select>
          </div>
          <div>
            <label htmlFor="exp-amt" className="mb-1 block text-xs font-medium">
              Amount ({currency}) <RequiredMark />
            </label>
            <input
              id="exp-amt"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={amountMajor}
              onChange={(e) => setAmountMajor(e.target.value)}
              className="field tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="exp-date" className="mb-1 block text-xs font-medium">
              Date
            </label>
            <input
              id="exp-date"
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="exp-sup" className="mb-1 block text-xs font-medium">
              Supplier <RequiredMark />
            </label>
            <input
              id="exp-sup"
              required
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="exp-ref" className="mb-1 block text-xs font-medium">
              Reference
            </label>
            <input
              id="exp-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className="field"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSheetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Record expense
            </Button>
          </div>
        </form>
      </FormSheet>

      <ConfirmDialog
        open={voidTarget !== null}
        onOpenChange={(o) => {
          if (!o) {
            setVoidTarget(null);
            setVoidReason("");
            setVoidError(null);
          }
        }}
        title="Void expense entry"
        description="Expenses are append-only. Voiding inserts a matching negative reversal entry."
        consequence={
          voidTarget
            ? `Reversal amount: -${formatMoneyMinor(voidTarget.amountMinor, voidTarget.currency)} (${voidTarget.supplier})`
            : ""
        }
        confirmLabel={
          voidTarget ? `Void ${formatMoneyMinor(voidTarget.amountMinor, voidTarget.currency)}` : "Void expense"
        }
        onConfirm={() => void handleVoid()}
      >
        <label htmlFor="void-exp-reason" className="mb-1 block text-xs font-medium">
          Reversal reason <RequiredMark />
        </label>
        <input
          id="void-exp-reason"
          required
          value={voidReason}
          onChange={(e) => {
            setVoidReason(e.target.value);
            if (voidError) setVoidError(null);
          }}
          className="field"
        />
        <Notice tone="error" className="mt-2">{voidError}</Notice>
      </ConfirmDialog>
    </div>
  );
}
