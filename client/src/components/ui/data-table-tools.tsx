"use client";

import React, { useCallback, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SortDirection = "asc" | "desc";

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDirection;
}

/**
 * Lightweight client-side sorter for the currently loaded table rows.
 * Does not alter API queries or server pagination cursors.
 */
export function useTableSort<T, K extends string>(
  rows: readonly T[],
  accessors: Record<K, (row: T) => string | number | null | undefined>,
  initial?: SortState<K> | null,
) {
  const [sort, setSort] = useState<SortState<K> | null>(initial ?? null);

  const toggleSort = useCallback((key: K) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }, []);

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const get = accessors[sort.key];
    if (!get) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = get(a);
      const bv = get(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: "base" });
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [accessors, rows, sort]);

  return { sort, toggleSort, sortedRows };
}

/** Accessible sortable table header button with `aria-sort` and subtle direction cue. */
export function SortableTh<K extends string>({
  column,
  label,
  sort,
  onToggle,
  align = "left",
  className,
}: {
  column: K;
  label: string;
  sort: SortState<K> | null;
  onToggle: (key: K) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const active = sort?.key === column;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th scope="col" aria-sort={ariaSort} className={cn(align === "right" && "text-right", className)}>
      <button
        type="button"
        onClick={() => onToggle(column)}
        className={cn(
          "inline-flex min-h-7 items-center gap-1 rounded-md px-0.5 text-left font-medium transition-colors hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-text)]",
          align === "right" && "ml-auto flex-row-reverse",
          active ? "text-[var(--color-text-primary)]" : "text-[var(--color-text-secondary)]",
        )}
      >
        <span>{label}</span>
        <Icon className={cn("h-3 w-3 shrink-0", active ? "opacity-100" : "opacity-45")} aria-hidden="true" />
      </button>
    </th>
  );
}
