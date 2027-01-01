"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  Bell,
  Calendar,
  Download,
  Home,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Music,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Sun,
  UserCheck,
  Users,
  WifiOff,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { BackToTop } from "@/components/layout/back-to-top";
import { Button } from "@/components/ui/button";
import { PageSkeleton } from "@/components/ui/skeleton";
import { ToastHost } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import type { Role } from "@/demo/types";
import { can, canOpenPage, homePage } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useBrand } from "@/lib/brand/brand-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { useServiceWorkerUpdate } from "@/lib/pwa/register-sw";
import { useTheme } from "@/lib/theme/theme-context";
import { cn } from "@/lib/utils";
import { roleLabel } from "@/lib/wording";
import { COMMAND_DESTINATIONS, DEMO_SERVER_ONLY_PATHS, MOBILE_ICONS, PUBLIC_PATHS } from "./nav-config";
import { isPageActive } from "./nav-model";
import { AccountMenu } from "./shell/account-menu";
import { AuthLayout } from "./shell/auth-layout";
import { CommandPalette } from "./shell/command-palette";
import { DesktopSidebar } from "./shell/desktop-sidebar";
import { KeyboardShortcuts } from "./shell/keyboard-shortcuts";
import { NavLinks } from "./shell/nav-links";
import { NotificationMenu } from "./shell/notification-menu";
import { WorkspaceMenu } from "./shell/workspace-menu";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * The application frame: keeps all dance-academy permissions, brand, notifications, offline controls,
 * install prompt, and branch switching intact while applying the clean glass-frame layout from v2.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { brand } = useBrand();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [serverActiveMembers, setServerActiveMembers] = useState<number | null>(null);
  const [serverAlerts, setServerAlerts] = useState({ billing: false, maintenance: false, leads: false });
  const [alertsSyncedAt, setAlertsSyncedAt] = useState<string | null>(null);
  const [alertsFailed, setAlertsFailed] = useState(false);
  const [branchSubmitting, setBranchSubmitting] = useState(false);

  const {
    loading,
    user,
    authenticated,
    mustChangePassword,
    online,
    branchName: sessionBranchName,
    branches,
    switchBranch,
    logout,
    apiFetch,
    unreadNotifications,
    setUnreadNotifications,
  } = useSession();
  const demoStore = useDemoStore();
  const { hasUpdate, applyUpdate } = useServiceWorkerUpdate();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const { prefs } = useCustomization();
  const demo = isDemoMode();

  const isPublicPath = PUBLIC_PATHS.has(pathname);
  const seesDesk = can(user, "desk.view");
  const homeHref = demo ? "/overview" : homePage(user);

  useEffect(() => {
    if (demo || loading) return;
    if (!authenticated && !isPublicPath) {
      router.replace("/login");
      return;
    }
    if (authenticated && mustChangePassword && pathname !== "/my-account") {
      router.replace("/my-account");
      return;
    }
    if (authenticated && pathname === "/overview" && homeHref !== "/overview") router.replace(homeHref);
  }, [demo, loading, authenticated, mustChangePassword, homeHref, isPublicPath, pathname, router]);

  useEffect(() => {
    if (demo || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "FORGE_NOTIFICATION") setUnreadNotifications((count) => count + 1);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [demo, setUnreadNotifications]);

  useEffect(() => {
    if (demo || !authenticated || !seesDesk) return;
    let active = true;
    void apiFetch<{
      activeMembers: number;
      alerts: { billing: boolean; maintenance: boolean; leads: boolean };
    }>("/api/v1/overview/alerts")
      .then(({ data }) => {
        if (!active) return;
        setServerActiveMembers(data.activeMembers);
        setServerAlerts({
          billing: data.alerts.billing,
          maintenance: data.alerts.maintenance,
          leads: data.alerts.leads,
        });
        setAlertsFailed(false);
        setAlertsSyncedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
      })
      .catch(() => {
        if (active) setAlertsFailed(true);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, seesDesk]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const standaloneQuery = window.matchMedia("(display-mode: standalone)");
    const onDisplayModeChange = (e: MediaQueryListEvent) => setIsStandalone(e.matches);
    const rafId = window.requestAnimationFrame(() => setIsStandalone(standaloneQuery.matches));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    standaloneQuery.addEventListener("change", onDisplayModeChange);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.cancelAnimationFrame(rafId);
      standaloneQuery.removeEventListener("change", onDisplayModeChange);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") setInstallPrompt(null);
  };

  const demoRole = demoStore.state.activeRole;
  const actor = demo ? { role: demoRole } : user;
  const role = actor?.role ?? null;
  const isStaff = role === "owner" || role === "manager" || role === "reception";
  const canAddStudent = can(actor, "students.edit");
  const canFindStudents = can(actor, "students.view");
  const primaryAddLabel = prefs.primaryAddRoute === "/enroll" ? "Enroll Student" : "Add Student";
  const resolvedTagline = prefs.brandTagline.trim() || brand.tagline;

  const roleDestinations = useMemo(
    () =>
      COMMAND_DESTINATIONS.filter((item) => {
        if (demo && DEMO_SERVER_ONLY_PATHS.has(item.href)) return false;
        return canOpenPage(demo ? { role: demoRole } : user, item.href, item.roles as string[] | undefined);
      }),
    [demo, demoRole, user],
  );

  const blockProtectedRender =
    !demo && !isPublicPath && (loading || !authenticated || (mustChangePassword && pathname !== "/my-account"));

  const demoActiveMembers = demoStore.state.members.filter(
    (m) => demoStore.getDerivedMemberStatus(m.id) === "active",
  ).length;
  const demoOpenInvoicesCount = demoStore.state.invoices.filter(
    (i) => i.status !== "void" && demoStore.getInvoiceOutstandingMinor(i.id) > 0,
  ).length;
  const demoDueRenewalsCount = demoStore.state.memberships.filter(
    (ms) => ms.status === "expired" || (ms.status === "active" && ms.endDate <= demoStore.state.todayGymDay),
  ).length;
  const demoAttentionCount = (demoOpenInvoicesCount > 0 ? 1 : 0) + (demoDueRenewalsCount > 0 ? 1 : 0);

  const workspaceName = demo ? demoStore.state.branch.name : sessionBranchName ?? "Forge Flagship";
  const activeMembersCount = demo ? demoActiveMembers : serverActiveMembers;
  const serverAttentionCount =
    (serverAlerts.billing && canOpenPage(actor, "/billing") ? 1 : 0) +
    (serverAlerts.maintenance && canOpenPage(actor, "/assets") ? 1 : 0) +
    (serverAlerts.leads && canOpenPage(actor, "/leads") ? 1 : 0);
  const attentionCount = demo ? demoAttentionCount : serverAttentionCount;
  const seesNotifications = demo
    ? canOpenPage(actor, "/notifications")
    : authenticated && canOpenPage(actor, "/notifications");
  const bellCount = attentionCount + (demo ? 2 : seesNotifications ? unreadNotifications : 0);
  const accountName = demo ? roleLabel(demoStore.state.activeRole) : user?.displayName ?? "Guest";
  const accountSub = demo
    ? `Demo · ${roleLabel(demoStore.state.activeRole)}`
    : user?.role
      ? user.roleName ?? roleLabel(user.role)
      : "Signed out";

  const ThemeIcon = themeMode === "light" ? Sun : themeMode === "dark" ? Moon : Monitor;
  const isAuthLayout =
    pathname === "/login" ||
    pathname === "/setup" ||
    (!demo && !authenticated && (pathname === "/offline" || pathname === "/403" || pathname === "/404"));

  if (isAuthLayout) {
    return (
      <AuthLayout
        online={online}
        demo={demo}
        authenticated={authenticated}
        homeHref={homeHref}
        workspaceName={workspaceName}
      >
        {children}
      </AuthLayout>
    );
  }

  const mobileTabs =
    user?.permissions && !demo
      ? roleDestinations
          .filter((item) => MOBILE_ICONS[item.href])
          .slice(0, 4)
          .map((item) => ({
            label: item.label.split(" (")[0]!.split(" & ")[0]!,
            href: item.href,
            icon: MOBILE_ICONS[item.href]!,
          }))
      : !demo && (user?.role === "member" || user?.role === "trainer")
        ? [
            { label: "Portal", href: "/portal", icon: Home },
            { label: "Practice Plans", href: "/workouts", icon: Music },
            { label: "Skill Reviews", href: "/assessments", icon: Activity },
            { label: "Classes", href: "/classes", icon: Calendar },
          ]
        : [
            { label: "Desk", href: "/overview", icon: Home },
            { label: "Students", href: "/members", icon: Users },
            { label: "Check-in", href: "/attendance", icon: UserCheck },
            { label: "Classes", href: "/classes", icon: Calendar },
          ];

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
          className="no-print flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
        >
          <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>You are offline. This action needs a connection.</span>
        </div>
      ) : null}

      {hasUpdate ? (
        <div
          role="status"
          className="no-print flex items-center justify-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-2 text-xs"
        >
          <span>A new version of {brand.shortName} is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="font-semibold text-[var(--color-accent-text)] underline"
          >
            Reload to update
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 w-full min-w-0 flex-1">
        <DesktopSidebar
          pathname={pathname}
          actor={actor}
          homeHref={homeHref}
          online={online}
          demo={demo}
          alertsSyncedAt={alertsSyncedAt}
          alertsFailed={alertsFailed}
        />

        <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
          {/* Desktop sticky glass header */}
          <header className="glass-navigation no-print sticky top-3 z-20 mx-5 mt-3 hidden min-h-[60px] flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] px-4 py-1.5 lg:flex">
            <WorkspaceMenu
              demo={demo}
              workspaceName={workspaceName}
              activeMembersCount={activeMembersCount}
              online={online}
              role={role}
            />

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Universal search command palette"
              className="flex h-10 min-w-0 max-w-lg flex-1 items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3.5 text-sm text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Search pages and students...</span>
              </span>
              <kbd className="shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--color-text-secondary)]">
                Ctrl K
              </kbd>
            </button>

            <div className="flex shrink-0 items-center gap-2">
              {!isStandalone && installPrompt ? (
                <Button type="button" variant="secondary" size="sm" allowOffline onClick={() => void handleInstallApp()}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Install app</span>
                </Button>
              ) : null}

              <NotificationMenu
                demo={demo}
                isStaff={isStaff}
                online={online}
                bellCount={bellCount}
                attentionCount={attentionCount}
                demoOpenInvoicesCount={demoOpenInvoicesCount}
                demoDueRenewalsCount={demoDueRenewalsCount}
                serverAlerts={serverAlerts}
                seesNotifications={seesNotifications}
                actor={actor}
              />

              <Link
                href="/settings"
                aria-label="Settings"
                title="Settings"
                className={cn(
                  "inline-flex h-10 w-10 items-center justify-center rounded-xl border transition-colors",
                  pathname === "/settings" || pathname.startsWith("/settings/") || pathname === "/my-account"
                    ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
                    : "border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text-primary)]",
                )}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>

              {canAddStudent ? (
                <Button asChild size="sm" className="min-h-10 rounded-xl px-3.5 text-sm">
                  <Link href={prefs.primaryAddRoute}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{primaryAddLabel}</span>
                  </Link>
                </Button>
              ) : null}

              <AccountMenu
                demo={demo}
                authenticated={authenticated}
                accountName={accountName}
                accountSub={accountSub}
                onOpenShortcuts={() => setShortcutsOpen(true)}
                onSignOut={logout}
              />
            </div>
          </header>

          {/* Mobile sticky top header */}
          <header className="glass-navigation glass-edgeless no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--color-border)] px-4 lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <Link href={homeHref} className="inline-flex min-w-0 text-[var(--color-text-primary)]">
                <BrandMark nameClassName="text-lg" />
              </Link>
              <span className="hidden truncate text-xs font-medium text-[var(--color-text-secondary)] sm:inline">
                · {workspaceName}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Search command palette"
                onClick={() => setSearchOpen(true)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>
              {seesNotifications ? (
                <Link
                  href="/notifications"
                  aria-label={demo || !unreadNotifications ? "Notifications" : `Notifications, ${unreadNotifications} new`}
                  className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  {!demo && unreadNotifications > 0 ? (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-danger-solid)] px-1 text-xs font-semibold text-[var(--color-danger-ink)] tabular-nums"
                    >
                      {unreadNotifications > 99 ? "99+" : unreadNotifications}
                    </span>
                  ) : null}
                </Link>
              ) : null}
              <button
                type="button"
                aria-label={`Theme: ${themeMode} (switch)`}
                onClick={() => setThemeMode(themeMode === "dark" ? "light" : themeMode === "light" ? "system" : "dark")}
                className="hidden min-h-11 min-w-11 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] sm:inline-flex"
              >
                <ThemeIcon className="h-4 w-4" aria-hidden="true" />
              </button>
              <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <Dialog.Trigger asChild>
                  <button
                    type="button"
                    aria-label="Open navigation menu"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                  >
                    <Menu className="h-5 w-5" aria-hidden="true" />
                  </button>
                </Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
                  <Dialog.Content
                    aria-label="Navigation menu"
                    className="glass-popover fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-[var(--color-border)] p-4 shadow-xl"
                  >
                    <Dialog.Description className="sr-only">
                      Primary navigation links and branch switcher.
                    </Dialog.Description>
                    <div className="mb-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Dialog.Title className="text-lg">
                          <BrandMark nameClassName="text-lg" />
                        </Dialog.Title>
                        <p className="mt-0.5 truncate text-xs text-[var(--color-text-secondary)]">{resolvedTagline}</p>
                      </div>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          aria-label="Close navigation menu"
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full hover:bg-[var(--color-bg-subtle)]"
                        >
                          <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                      </Dialog.Close>
                    </div>
                    {!demo && branches.length > 1 ? (
                      <div className="mb-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5">
                        <label
                          htmlFor="mobile-branch-select"
                          className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]"
                        >
                          Active branch
                        </label>
                        <select
                          id="mobile-branch-select"
                          disabled={branchSubmitting}
                          value={branches.find((b) => b.isCurrent)?.id ?? ""}
                          onChange={async (e) => {
                            const id = e.target.value;
                            if (!id) return;
                            setBranchSubmitting(true);
                            try {
                              await switchBranch(id);
                              setDrawerOpen(false);
                            } finally {
                              setBranchSubmitting(false);
                            }
                          }}
                          className="field field-sm w-full"
                        >
                          {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                    <div className="flex-1 overflow-y-auto">
                      <NavLinks pathname={pathname} actor={actor} demo={demo} onNavigate={() => setDrawerOpen(false)} />
                    </div>
                    <div className="border-t border-[var(--color-border)] pt-3">
                      {canAddStudent ? (
                        <Button asChild className="mb-2 w-full">
                          <Link href={prefs.primaryAddRoute} onClick={() => setDrawerOpen(false)}>
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            <span>{primaryAddLabel}</span>
                          </Link>
                        </Button>
                      ) : null}
                      <Link
                        href="/settings"
                        onClick={() => setDrawerOpen(false)}
                        className="mb-1 flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <Settings className="h-4 w-4" aria-hidden="true" />
                        <span>Settings</span>
                      </Link>
                      {!demo && authenticated ? (
                        <>
                          <Link
                            href="/settings/account"
                            onClick={() => setDrawerOpen(false)}
                            className="mb-1 flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            <Shield className="h-4 w-4" aria-hidden="true" />
                            <span>Account &amp; security</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerOpen(false);
                              void logout();
                            }}
                            className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-sm font-medium text-[var(--color-danger-text)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            <LogOut className="h-4 w-4" aria-hidden="true" />
                            <span>Log out</span>
                          </button>
                        </>
                      ) : null}
                    </div>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
          </header>

          {demo ? (
            <div
              role="status"
              className="no-print mx-4 mt-2 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)]/90 px-3.5 py-1.5 text-xs font-medium text-[var(--color-warning-text)] lg:mx-5"
            >
              <span>Demo mode · Fictional sample data (not saved to a live database)</span>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5">
                  <span>Role:</span>
                  <select
                    aria-label="Demo role"
                    value={demoStore.state.activeRole}
                    onChange={(e) => demoStore.setActiveRole(e.target.value as Role)}
                    className="select-compact rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] py-0.5 pl-2 text-xs text-[var(--color-text-primary)]"
                  >
                    <option value="owner">Super admin</option>
                    <option value="manager">Branch admin</option>
                    <option value="reception">Front desk</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={demoStore.resetDemo}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-0.5 font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Reset demo</span>
                </button>
              </div>
            </div>
          ) : null}

          <main id="main-content" tabIndex={-1} className="@container mx-auto w-full min-w-0 max-w-[1400px] flex-1 p-4 pb-24 outline-none sm:p-6 sm:pb-24">
            {blockProtectedRender ? <PageSkeleton label="workspace" /> : children}
          </main>
        </div>
      </div>

      <CommandPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        destinations={roleDestinations}
        canFindStudents={canFindStudents}
      />

      <KeyboardShortcuts
        actor={actor}
        demo={demo}
        helpOpen={shortcutsOpen}
        onHelpOpenChange={setShortcutsOpen}
        onOpenSearch={() => setSearchOpen((prev) => !prev)}
      />

      <nav
        aria-label="Mobile shortcuts"
        className="glass-navigation glass-edgeless no-print fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t border-[var(--color-border)] pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = isPageActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 text-xs font-medium",
                active ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="max-w-full truncate px-1">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-[var(--color-text-secondary)]"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      <BackToTop />
      <ToastHost />
    </div>
  );
}
