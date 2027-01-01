import React from "react";
import { BarChart3, IndianRupee, Repeat, Undo2 } from "lucide-react";
import { notificationTime, type StaffNotification } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const ICONS = { payment: IndianRupee, refund: Undo2, autopay: Repeat, daily_summary: BarChart3 };

/** One notification, in the bell and on the full page. */
export function NotificationLine({ item, unread, showBranch, clamp }: { item: StaffNotification; unread: boolean; showBranch?: boolean; clamp?: boolean }) {
  const Icon = ICONS[item.kind];
  return (
    <span className="flex items-start gap-2.5">
      <span className={cn("mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", item.kind === "refund" ? "bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]" : "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]")}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--color-text-primary)]">{item.title}{unread ? <span className="sr-only"> (new)</span> : null}</span>
          {unread ? <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[var(--color-accent)]" /> : null}
        </span>
        <span className={cn("block text-xs text-[var(--color-text-secondary)]", clamp && "line-clamp-2")}>{item.body}</span>
        <span className="block text-xs text-[var(--color-text-secondary)]">{notificationTime(item.createdAt)}{showBranch ? ` · ${item.branchName}` : ""}</span>
      </span>
    </span>
  );
}

export const notificationHref = (item: StaffNotification) => item.kind === "daily_summary" ? `/notifications?open=${encodeURIComponent(item.id)}` : item.href ?? "/notifications";
