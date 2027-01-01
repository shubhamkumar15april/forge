"use client";

import React from "react";
import Link from "next/link";
import { Monitor, Moon, Sun, WifiOff } from "lucide-react";
import { BrandLogo } from "@/components/brand/brand-mark";
import { useBrand } from "@/lib/brand/brand-context";
import { useTheme, type ForgeThemeMode } from "@/lib/theme/theme-context";

export function AuthLayout({
  children,
  online,
  demo,
  authenticated,
  homeHref,
  workspaceName,
}: {
  children: React.ReactNode;
  online: boolean;
  demo: boolean;
  authenticated: boolean;
  homeHref: string;
  workspaceName: string;
}) {
  const { brand } = useBrand();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const ThemeIcon = themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;

  return (
    <div className="flex min-h-screen flex-col text-[var(--color-text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-xl focus:border focus:border-[var(--color-accent)] focus:bg-[var(--color-bg-surface)] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-[var(--color-text-primary)] focus:shadow-lg"
      >
        Skip to main content
      </a>
      {!online ? (
        <div
          role="alert"
          className="flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>You are offline. This action needs a connection.</span>
        </div>
      ) : null}

      <header className="glass-navigation glass-edgeless border-b border-[var(--color-border)] px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <Link href={authenticated ? homeHref : "/login"} className="flex items-center gap-2.5">
            <BrandLogo />
            <div>
              <p className="font-display text-base leading-none font-bold tracking-tight" data-testid="brand-name">
                {brand.shortName}
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{brand.tagline}</p>
            </div>
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <label className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-[var(--color-text-primary)]">
              <ThemeIcon className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
              <select
                aria-label="Theme preference"
                value={themeMode}
                onChange={(e) => setThemeMode(e.target.value as ForgeThemeMode)}
                className="bg-transparent text-xs font-medium text-[var(--color-text-primary)] focus:outline-none"
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </label>
            <span className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary)]">
              {demo ? "Demo" : "Server"}
            </span>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col justify-center px-4 py-8 outline-none sm:px-6">
        {children}
      </main>

      <footer className="border-t border-[var(--color-border)] px-4 py-3 text-center text-xs text-[var(--color-text-secondary)]">
        {workspaceName} · Single-origin secure session
      </footer>
    </div>
  );
}
