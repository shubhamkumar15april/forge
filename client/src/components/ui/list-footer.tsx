"use client";

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export interface PagedReadState {
  items: readonly unknown[];
  hasMore: boolean;
  loadingMore: boolean;
  moreError?: string | null;
  loadMore: () => void | Promise<void>;
}

/**
 * The end of every list: how much of it is on screen, and the button for the next part.
 */
export function ListFooter({
  shown,
  total,
  hasMore,
  loading = false,
  error,
  onMore,
  label,
  className,
}: {
  shown: number;
  total?: number;
  hasMore: boolean;
  loading?: boolean;
  error?: string | null;
  onMore: () => void;
  label: string;
  className?: string;
}) {
  if (shown === 0 && !hasMore) return null;
  const count = hasMore
    ? total === undefined
      ? `First ${shown} shown`
      : `${shown} of ${total} shown`
    : shown === 1
      ? "1 result"
      : `All ${shown} shown`;
  return (
    <div
      className={cn(
        "flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-secondary)]",
        className,
      )}
    >
      <p aria-live="polite" className="tabular-nums">
        {count}
      </p>
      {error ? (
        <p role="alert" className="text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      {hasMore ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={loading}
          onClick={onMore}
          className="max-sm:w-full"
        >
          {label}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * `ListFooter` for a cursor-paged list; a failed page keeps the rows already shown and can be tried again.
 */
export function LoadMore({
  read,
  label,
  count,
  className,
}: {
  read: PagedReadState;
  label: string;
  count?: number;
  className?: string;
}) {
  if (!read.hasMore && count === undefined) return null;
  return (
    <ListFooter
      shown={count ?? read.items.length}
      hasMore={read.hasMore}
      loading={read.loadingMore}
      error={read.moreError}
      onMore={() => void read.loadMore()}
      label={label}
      className={className}
    />
  );
}

/** Shows a list that is already in the browser a part at a time, with the props its `ListFooter` needs. */
export function useShownRows<Row>(rows: readonly Row[], step: number) {
  const [extra, setExtra] = useState(0);
  const shown = rows.slice(0, step + extra);
  return {
    rows: shown,
    footer: {
      shown: shown.length,
      total: rows.length,
      hasMore: shown.length < rows.length,
      onMore: () => setExtra((current) => current + step),
    },
  };
}
