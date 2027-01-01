"use client";

import React from "react";
import Link from "next/link";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  LogOut,
  MapPin,
  Monitor,
  Moon,
  Palette,
  Plug,
  Shield,
  Sun,
  User,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuContent, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { can, canOpenPage } from "@/lib/access/permissions";
import { useTheme } from "@/lib/theme/theme-context";
import { cn } from "@/lib/utils";
import type { NavActor } from "../nav-model";

export function AccountMenu({
  demo,
  authenticated,
  accountName,
  accountSub,
  branchesCount,
  actor,
  onSignOut,
}: {
  demo: boolean;
  authenticated: boolean;
  accountName: string;
  accountSub: string;
  branchesCount: number;
  actor: NavActor | null | undefined;
  onSignOut: () => Promise<void>;
}) {
  const { mode: themeMode, setMode: setThemeMode } = useTheme();

  const rowClass =
    "flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs hover:bg-[var(--color-bg-subtle)]";

  return (
    <Menu>
      <MenuTrigger>
        <button
          type="button"
          aria-label="Account menu"
          className="flex h-10 items-center gap-1.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 hover:border-[var(--color-border-strong)]"
        >
          <Avatar name={accountName} className="h-7 w-7 text-xs" />
          <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
        </button>
      </MenuTrigger>

      <MenuContent align="end" className="w-80">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={accountName} className="h-8 w-8" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{accountName}</p>
              <p className="truncate text-xs text-[var(--color-text-secondary)]">{accountSub}</p>
            </div>
          </div>
          <Link
            href="/settings"
            className="shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--color-accent-text)] hover:border-[var(--color-accent)]"
          >
            Settings
          </Link>
        </div>

        <div
          className="mt-2 grid grid-cols-3 gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1"
          role="group"
          aria-label="Color theme"
        >
          {(
            [
              { id: "dark" as const, label: "Dark", Icon: Moon },
              { id: "light" as const, label: "Light", Icon: Sun },
              { id: "system" as const, label: "System", Icon: Monitor },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = themeMode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setThemeMode(id)}
                className={cn(
                  "inline-flex min-h-8 items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                  active
                    ? "bg-[var(--color-accent)] text-[var(--color-accent-ink)]"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]",
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {canOpenPage(actor, "/settings/branch", ["owner", "manager"]) ? (
          <>
            <p className="mt-3 px-2.5 pb-1 text-xs font-medium text-[var(--color-text-secondary)]">Workspace</p>
            <div className="space-y-0.5">
              <Link href="/settings/branch" className={rowClass}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <Building2 className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-medium text-[var(--color-text-primary)]">Branch &amp; policies</span>
                    <span className="block truncate text-xs text-[var(--color-text-secondary)]">Timezone, currency and rules</span>
                  </span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              </Link>
              <Link href="/settings/locations" className={rowClass}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <MapPin className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-medium text-[var(--color-text-primary)]">Locations &amp; branches</span>
                    <span className="block truncate text-xs text-[var(--color-text-secondary)]">Switch or add branches</span>
                  </span>
                </span>
                {!demo && branchesCount > 1 ? (
                  <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--color-accent-text)] tabular-nums">
                    {branchesCount}
                  </span>
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                )}
              </Link>
              <Link href="/settings/integrations" className={rowClass}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <Plug className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-medium text-[var(--color-text-primary)]">Integrations</span>
                    <span className="block truncate text-xs text-[var(--color-text-secondary)]">Payments, SMS and doors</span>
                  </span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              </Link>
              <Link href="/settings/team" className={rowClass}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <Shield className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block font-medium text-[var(--color-text-primary)]">Team &amp; compliance</span>
                    <span className="block truncate text-xs text-[var(--color-text-secondary)]">Staff, audit and privacy</span>
                  </span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              </Link>
            </div>
          </>
        ) : null}

        <p className="mt-3 px-2.5 pb-1 text-xs font-medium text-[var(--color-text-secondary)]">Preferences</p>
        <div className="space-y-0.5">
          {can(actor, "desk.view") ? (
            <Link href="/settings/desk" className={rowClass}>
              <span className="flex min-w-0 items-center gap-2.5">
                <LayoutGrid className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-medium text-[var(--color-text-primary)]">Studio Desk layout</span>
                  <span className="block truncate text-xs text-[var(--color-text-secondary)]">KPIs, widgets and shortcuts</span>
                </span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
            </Link>
          ) : null}
          <Link href="/settings/appearance" className={rowClass}>
            <span className="flex min-w-0 items-center gap-2.5">
              <Palette className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-medium text-[var(--color-text-primary)]">Appearance &amp; menu</span>
                <span className="block truncate text-xs text-[var(--color-text-secondary)]">Presets, palette and pins</span>
              </span>
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
          </Link>
          {!demo ? (
            <Link href="/settings/account" className={rowClass}>
              <span className="flex min-w-0 items-center gap-2.5">
                <User className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-medium text-[var(--color-text-primary)]">Account &amp; security</span>
                  <span className="block truncate text-xs text-[var(--color-text-secondary)]">Password, sessions and MFA</span>
                </span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        {!demo && authenticated ? (
          <>
            <MenuSeparator />
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--color-danger-text)] hover:bg-[var(--color-danger-bg)]/60"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
