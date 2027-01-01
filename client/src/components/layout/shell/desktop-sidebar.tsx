"use client";

import React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { BrandLogo, BrandMark } from "@/components/brand/brand-mark";
import { useBrand } from "@/lib/brand/brand-context";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";
import type { NavActor } from "../nav-model";
import { NavLinks } from "./nav-links";

export function DesktopSidebar({
  pathname,
  actor,
  homeHref,
  online,
  demo,
  alertsSyncedAt,
  alertsFailed,
}: {
  pathname: string;
  actor: NavActor | null | undefined;
  homeHref: string;
  online: boolean;
  demo: boolean;
  alertsSyncedAt?: string | null;
  alertsFailed?: boolean;
}) {
  const { brand } = useBrand();
  const { prefs, updatePrefs } = useCustomization();
  const collapsed = Boolean(prefs.nav.sidebarCollapsed);
  const resolvedTagline = prefs.brandTagline.trim() || brand.tagline;
  const syncTitle = demo
    ? "Local demo · no real data saved"
    : !online
      ? "Offline · Server"
      : alertsFailed
        ? "Online · Alert sync unavailable"
        : alertsSyncedAt
          ? `Online · Alerts synced ${alertsSyncedAt}`
          : "Online · Server";

  return (
    <aside
      className={cn(
        "glass-navigation no-print hidden shrink-0 flex-col rounded-2xl border border-[var(--color-border)] py-4 transition-[width] duration-200 lg:sticky lg:top-3 lg:my-3 lg:ml-3 lg:flex lg:max-h-[calc(100vh-1.5rem)]",
        collapsed ? "w-[72px] px-2" : "w-60 px-3 xl:w-[256px]",
      )}
    >
      {collapsed ? (
        <div className="flex flex-col items-center gap-2.5 pb-3">
          <Link
            href={homeHref}
            title={brand.name}
            aria-label={brand.name}
            className="inline-flex text-[var(--color-text-primary)]"
          >
            <BrandLogo />
          </Link>
          <button
            type="button"
            aria-label="Expand sidebar"
            aria-expanded={false}
            title="Expand sidebar"
            onClick={() => updatePrefs((prev) => ({ ...prev, nav: { ...prev.nav, sidebarCollapsed: false } }))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-2 px-2 pb-3">
          <div className="min-w-0">
            <Link href={homeHref} className="inline-flex max-w-full text-[var(--color-text-primary)]">
              <BrandMark nameClassName="text-lg" />
            </Link>
            <p className="mt-0.5 truncate text-xs text-[var(--color-text-secondary)]">{resolvedTagline}</p>
          </div>
          <button
            type="button"
            aria-label="Collapse sidebar"
            aria-expanded={true}
            title="Collapse sidebar"
            onClick={() => updatePrefs((prev) => ({ ...prev, nav: { ...prev.nav, sidebarCollapsed: true } }))}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className={cn("mt-1 min-h-0 flex-1 overflow-y-auto", collapsed ? "" : "pr-1")}>
        <NavLinks pathname={pathname} actor={actor} demo={demo} collapsed={collapsed} />
      </div>

      <div className={cn("mt-3 border-t border-[var(--color-border)] pt-3", collapsed ? "flex justify-center px-1" : "px-2")}>
        {collapsed ? (
          <span
            title={syncTitle}
            className={cn(
              "h-2 w-2 rounded-full",
              !online ? "bg-[var(--color-danger)]" : alertsFailed ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]",
            )}
          />
        ) : (
          <div className="flex items-center justify-between text-xs text-[var(--color-text-secondary)]" title={syncTitle}>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  !online ? "bg-[var(--color-danger)]" : alertsFailed ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]",
                )}
                aria-hidden="true"
              />
              <span>{demo ? "Local demo" : online ? (alertsFailed ? "Sync paused" : "Online") : "Offline"}</span>
            </span>
            <span className="font-mono text-xs tabular-nums">
              {demo ? "Sandbox" : alertsSyncedAt ? alertsSyncedAt : "Server"}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
