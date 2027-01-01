"use client";

import React from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { BellList } from "@/components/notifications/bell-list";
import { Menu, MenuContent, MenuTrigger } from "@/components/ui/menu";
import { canOpenPage } from "@/lib/access/permissions";
import type { NavActor } from "../nav-model";

export function NotificationMenu({
  demo,
  isStaff,
  online,
  bellCount,
  attentionCount,
  demoOpenInvoicesCount,
  demoDueRenewalsCount,
  serverAlerts,
  seesNotifications,
  actor,
}: {
  demo: boolean;
  isStaff: boolean;
  online: boolean;
  bellCount: number;
  attentionCount: number;
  demoOpenInvoicesCount: number;
  demoDueRenewalsCount: number;
  serverAlerts: { billing: boolean; maintenance: boolean; leads: boolean };
  seesNotifications: boolean;
  actor: NavActor | null | undefined;
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Menu onOpenChange={setOpen}>
      <MenuTrigger>
        <button
          type="button"
          aria-label="Notification center"
          aria-expanded={open}
          className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]"
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          {bellCount > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-danger-solid)] px-1 text-xs font-semibold text-[var(--color-danger-ink)] ring-2 ring-[var(--color-bg-sidebar)] tabular-nums">
              {bellCount > 99 ? "99+" : bellCount}
            </span>
          ) : null}
        </button>
      </MenuTrigger>

      <MenuContent align="end" className="w-80 p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-semibold text-[var(--color-text-primary)]">Notifications</p>
          <span className="text-xs text-[var(--color-text-secondary)]">{online ? "Live" : "Offline"}</span>
        </div>
        <div className="space-y-1.5 text-sm">
          {isStaff ? (
            attentionCount > 0 ? (
              <>
                {(demo ? demoOpenInvoicesCount > 0 : serverAlerts.billing && canOpenPage(actor, "/billing")) ? (
                  <Link
                    href="/billing"
                    className="block rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-medium hover:bg-[var(--color-bg-hover)]"
                  >
                    Review open invoices &amp; dues
                  </Link>
                ) : null}
                {(demo ? demoDueRenewalsCount > 0 : serverAlerts.billing) ? (
                  <Link
                    href="/renewals"
                    className="block rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-medium hover:bg-[var(--color-bg-hover)]"
                  >
                    Check upcoming enrolment renewals
                  </Link>
                ) : null}
                {!demo && serverAlerts.leads ? (
                  <Link
                    href="/leads?followUpDue=true"
                    className="block rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-medium hover:bg-[var(--color-bg-hover)]"
                  >
                    Review enquiry follow-ups due today
                  </Link>
                ) : null}
                {!demo && serverAlerts.maintenance && canOpenPage(actor, "/assets") ? (
                  <Link
                    href="/assets"
                    className="block rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-medium hover:bg-[var(--color-bg-hover)]"
                  >
                    Resolve overdue equipment maintenance
                  </Link>
                ) : null}
              </>
            ) : seesNotifications ? null : (
              <p className="rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                All caught up — no pending alerts.
              </p>
            )
          ) : (
            <Link
              href="/classes"
              className="block rounded-xl bg-[var(--color-bg-subtle)] px-3 py-2 text-xs font-medium hover:bg-[var(--color-bg-hover)]"
            >
              View upcoming classes
            </Link>
          )}
          {seesNotifications ? <BellList onNavigate={() => setOpen(false)} /> : null}
        </div>
      </MenuContent>
    </Menu>
  );
}
