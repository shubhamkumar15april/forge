"use client";

import React from "react";
import Link from "next/link";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";
import { MEMBER_NAV_ITEMS, NAV_SECTIONS } from "../nav-config";
import {
  allVisibleAreas,
  canSeePage,
  isAreaActive,
  isAreaHidden,
  isAreaPinned,
  isPageActive,
  type NavActor,
  type VisibleArea,
} from "../nav-model";

const LINK_BASE =
  "relative flex min-h-11 items-center rounded-xl text-sm font-medium transition-colors lg:min-h-9";

function linkStyle(active: boolean, collapsed: boolean): string {
  return cn(
    LINK_BASE,
    collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
    active
      ? collapsed
        ? "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)]"
        : "bg-[var(--color-accent-soft)] font-semibold text-[var(--color-accent-text)] before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-[var(--color-accent)]"
      : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]/70 hover:text-[var(--color-text-primary)]",
  );
}

export function NavLinks({
  pathname,
  actor,
  demo,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  actor: NavActor | null | undefined;
  demo: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { prefs } = useCustomization();

  // Students (role member) keep one plain list without group headings.
  if (actor?.role === "member") {
    const items = MEMBER_NAV_ITEMS.filter((item) => canSeePage(actor, demo, item));
    return (
      <nav aria-label="Primary navigation" className="space-y-1">
        <ul className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = isPageActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  aria-label={collapsed ? item.label : undefined}
                  title={collapsed ? item.label : undefined}
                  className={linkStyle(active, collapsed)}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!collapsed ? <span className="truncate">{item.label}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  const allAreas = allVisibleAreas(actor, demo);
  const pinnedAreas = allAreas.filter(
    (entry) => isAreaPinned(entry, prefs.nav.pinnedHrefs) && !isAreaHidden(entry, prefs.nav.hiddenHrefs),
  );
  const pinnedIds = new Set(pinnedAreas.map((entry) => entry.area.id));

  const renderArea = (entry: VisibleArea, keyPrefix = "") => {
    const Icon = entry.area.icon;
    const active = isAreaActive(pathname, entry);
    return (
      <li key={`${keyPrefix}${entry.area.id}`}>
        <Link
          href={entry.href}
          onClick={onNavigate}
          aria-current={active ? "page" : undefined}
          aria-label={collapsed ? entry.label : undefined}
          title={collapsed ? entry.label : undefined}
          className={linkStyle(active, collapsed)}
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed ? <span className="truncate">{entry.label}</span> : null}
        </Link>
      </li>
    );
  };

  return (
    <nav aria-label="Primary navigation" className="space-y-4">
      {pinnedAreas.length > 0 ? (
        <div>
          {!collapsed ? (
            <p className="mb-1 px-2.5 text-xs font-medium text-[var(--color-accent-text)]">Pinned</p>
          ) : null}
          <ul className="space-y-0.5">{pinnedAreas.map((entry) => renderArea(entry, "pin-"))}</ul>
        </div>
      ) : null}

      {NAV_SECTIONS.map((section, idx) => {
        const entries = allAreas.filter(
          (entry) =>
            entry.heading === section.heading &&
            !pinnedIds.has(entry.area.id) &&
            (!isAreaHidden(entry, prefs.nav.hiddenHrefs) || isAreaActive(pathname, entry)),
        );
        if (entries.length === 0) return null;

        return (
          <div key={section.heading}>
            {collapsed ? (
              idx > 0 || pinnedAreas.length > 0 ? (
                <div className="mx-2 my-2 border-t border-[var(--color-border)]/70" aria-hidden="true" />
              ) : null
            ) : (
              <p className="mb-1 px-2.5 text-xs font-semibold tracking-wide text-[var(--color-text-secondary)]/85">{section.heading}</p>
            )}
            <ul className="space-y-0.5">{entries.map((entry) => renderArea(entry))}</ul>
          </div>
        );
      })}
    </nav>
  );
}
