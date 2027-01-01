"use client";

import React, { useEffect } from "react";
import { Button } from "./button";

/**
 * Sticky unsaved-changes action bar with optional browser `beforeunload` warning.
 * Renders only when `dirty` is true so forms avoid duplicate action rows.
 */
export function UnsavedBar({
  dirty,
  message = "Unsaved changes",
  discardLabel = "Discard",
  saveLabel = "Save",
  saving = false,
  onDiscard,
  onSave,
  saveType = "submit",
  warnBeforeUnload = true,
  ariaLabel = "Unsaved changes bar",
}: {
  dirty: boolean;
  message?: string;
  discardLabel?: string;
  saveLabel?: string;
  saving?: boolean;
  onDiscard: () => void;
  onSave?: () => void;
  saveType?: "submit" | "button";
  warnBeforeUnload?: boolean;
  ariaLabel?: string;
}) {
  useEffect(() => {
    if (!dirty || !warnBeforeUnload) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, warnBeforeUnload]);

  if (!dirty) return null;

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className="no-print sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 py-2.5 shadow-lg max-lg:bottom-20"
    >
      <span className="text-xs font-medium text-[var(--color-text-secondary)]">{message}</span>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onDiscard}>
          {discardLabel}
        </Button>
        <Button type={saveType} size="sm" loading={saving} onClick={onSave}>
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}
