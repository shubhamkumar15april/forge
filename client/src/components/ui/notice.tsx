import React from "react";
import { cn } from "@/lib/utils";

/** Shared input styling for the small back-office forms. */
export const fieldClass = "field w-full";

/** An inline error (role=alert), warning, or success (role=status) message. */
export function Notice({
  tone,
  className,
  children,
}: {
  tone: "error" | "success" | "warning";
  className?: string;
  children: React.ReactNode;
}) {
  if (!children) return null;
  if (tone === "error") {
    return (
      <p
        role="alert"
        className={cn(
          "rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]",
          className,
        )}
      >
        {children}
      </p>
    );
  }
  if (tone === "warning") {
    return (
      <p
        role="status"
        className={cn(
          "rounded-lg border border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]",
          className,
        )}
      >
        {children}
      </p>
    );
  }
  return (
    <p
      role="status"
      className={cn(
        "rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]",
        className,
      )}
    >
      {children}
    </p>
  );
}
