"use client";

import React from "react";
import Link from "next/link";
import {
  ChevronDown,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  Sun,
  UserRound,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useTheme } from "@/lib/theme/theme-context";
import { cn } from "@/lib/utils";

/**
 * Desktop header account menu: identity, theme switch, shortcuts, My account, and sign-out.
 * Settings has a single entry point: the gear icon beside it in the top bar (matching v2).
 */
export function AccountMenu({
  demo,
  authenticated,
  accountName,
  accountSub,
  onOpenShortcuts,
  onSignOut,
}: {
  demo: boolean;
  authenticated: boolean;
  accountName: string;
  accountSub: string;
  onOpenShortcuts: () => void;
  onSignOut: () => Promise<void>;
}) {
  const { mode: themeMode, setMode: setThemeMode } = useTheme();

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

      <MenuContent align="end" className="w-72">
        <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2">
          <Avatar name={accountName} className="h-8 w-8 shrink-0" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{accountName}</p>
            <p className="truncate text-xs text-[var(--color-text-secondary)]">{accountSub}</p>
          </div>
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

        <MenuSeparator />

        <div className="space-y-0.5">
          {!demo ? (
            <MenuItem asChild>
              <Link href="/my-account">
                <UserRound className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                <span className="min-w-0 flex-1">My account</span>
              </Link>
            </MenuItem>
          ) : null}

          <MenuItem onSelect={onOpenShortcuts}>
            <Keyboard className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
            <span className="min-w-0 flex-1">Keyboard shortcuts</span>
            <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--color-text-secondary)]">
              ?
            </kbd>
          </MenuItem>

          {!demo && authenticated ? (
            <MenuItem tone="danger" onSelect={() => void onSignOut()}>
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Log out</span>
            </MenuItem>
          ) : null}
        </div>
      </MenuContent>
    </Menu>
  );
}
