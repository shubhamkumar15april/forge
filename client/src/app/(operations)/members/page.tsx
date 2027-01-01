"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  RefreshCw,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterBar, FilterCheck, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { ListFooter } from "@/components/ui/list-footer";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines, SkeletonRows } from "@/components/ui/skeleton";
import { TableRegion } from "@/components/ui/table-region";
import { useScrollEdges } from "@/components/ui/use-scroll-edges";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { MemberAddWorkspace } from "@/components/members/member-add-workspace";
import {
  MemberAccountPanel,
  MemberAttendancePanel,
  MemberEnrollReceiptPanel,
  MemberIssuesPanel,
  MemberRenewalsPanel,
} from "@/components/members/member-workspace-panels";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { diffDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";
import { can, canOpenPage } from "@/lib/access/permissions";

type MembersTabId =
  | "directory"
  | "add"
  | "enroll"
  | "attendance"
  | "renewals"
  | "account"
  | "issues";

const VALID_TABS = new Set<MembersTabId>([
  "directory",
  "add",
  "enroll",
  "attendance",
  "renewals",
  "account",
  "issues",
]);

interface NavGroupItem {
  id: MembersTabId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  badge?: string;
}

const TAB_TITLES: Record<MembersTabId, { title: string; subtitle: string }> = {
  directory: {
    title: "Students",
    subtitle: "Operational directory for intake, billing receipts, attendance, renewals, and student issues",
  },
  add: {
    title: "Students · Add & Duplicate Check",
    subtitle: "Register new students with real-time duplicate name and phone screening at bottom",
  },
  enroll: {
    title: "Students · Enrol & Fee Receipts",
    subtitle: "Assign fee plans, collect payments, and issue printable fee receipts",
  },
  attendance: {
    title: "Students · Attendance Desk",
    subtitle: "Verify gate access status, check in students, and review recent floor visits",
  },
  renewals: {
    title: "Students · Monitor Renewals",
    subtitle: "Track expiring enrolments, log follow-ups, and trigger 1-click renewals",
  },
  account: {
    title: "Students · Student Account 360°",
    subtitle: "Inspect balances, active enrolments, invoices, payment receipts, and activity",
  },
  issues: {
    title: "Students · Handle Student Issues",
    subtitle: "Triage unpaid dues, failed biometric door syncs, and student deletion requests",
  },
};

function MembersHubFrame({
  demo,
  directoryActions,
  directoryContent,
  renewalsBadge,
  issuesBadge,
}: {
  demo: boolean;
  directoryActions: React.ReactNode;
  directoryContent: React.ReactNode;
  renewalsBadge?: string;
  issuesBadge?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useSession();
  const { state: demoState } = useDemoStore();
  const demoRole = demoState.activeRole;
  const me = useMemo(() => (demo ? { role: demoRole } : user), [demo, demoRole, user]);
  const canImport = can(me, "students.import");
  const tabs = useMemo(() => {
    const allowed = new Set<MembersTabId>(["directory"]);
    if (can(me, "students.edit")) allowed.add("add");
    if (can(me, "students.enrol")) allowed.add("enroll").add("renewals");
    if (can(me, "attendance.manage")) allowed.add("attendance");
    if (can(me, "billing.view")) allowed.add("account").add("issues");
    return allowed;
  }, [me]);

  const rawTab = searchParams.get("tab") as MembersTabId | null;
  const activeTab: MembersTabId = rawTab && VALID_TABS.has(rawTab) && tabs.has(rawTab) ? rawTab : "directory";
  const scopedMemberId = searchParams.get("memberId") ?? "";
  const scopedStep = searchParams.get("step") === "enroll" ? "enroll" : undefined;

  const tabStripRef = React.useRef<HTMLDivElement>(null);
  useScrollEdges(tabStripRef);
  const [tabHistory, setTabHistory] = useState<string[]>([]);

  const navigateTab = (tab: MembersTabId, extra?: { memberId?: string; step?: "enroll" | "pay_now" }) => {
    const currentQs = searchParams.toString();
    const currentUrl = currentQs ? `${pathname}?${currentQs}` : pathname;
    const next = new URLSearchParams();
    if (tab !== "directory") next.set("tab", tab);
    if (extra?.memberId) next.set("memberId", extra.memberId);
    if (extra?.step) next.set("step", extra.step);
    const qs = next.toString();
    const nextUrl = qs ? `${pathname}?${qs}` : pathname;
    if (nextUrl !== currentUrl) {
      setTabHistory((prev) => [...prev.slice(-9), currentUrl]);
      router.push(nextUrl, { scroll: false });
    }
  };

  const navigateBack = () => {
    if (tabHistory.length > 0) {
      const previous = tabHistory[tabHistory.length - 1]!;
      setTabHistory((prev) => prev.slice(0, -1));
      router.push(previous, { scroll: false });
      return;
    }
    navigateTab("directory");
  };

  const actionItems: NavGroupItem[] = useMemo(() => {
    const items: NavGroupItem[] = [
      {
        id: "add",
        label: "Add student & check",
        description: "Register student with live bottom duplicate screen",
        icon: UserPlus,
      },
      {
        id: "enroll",
        label: "Enrol & fee receipts",
        description: "Assign plans, collect fees, and print receipts",
        icon: CreditCard,
      },
      {
        id: "attendance",
        label: "Track attendance",
        description: "Gate verification, desk check-ins, and overrides",
        icon: ClipboardCheck,
      },
      {
        id: "renewals",
        label: "Monitor renewals",
        description: "Upcoming expiries, follow-ups, and quick renew",
        icon: RefreshCw,
        ...(renewalsBadge ? { badge: renewalsBadge } : {}),
      },
    ];
    return items.filter((item) => tabs.has(item.id));
  }, [tabs, renewalsBadge]);

  const canSeeLeads = !demo && canOpenPage(me, "/leads", ["owner", "manager", "reception"]);
  const canSeePlans = canOpenPage(me, "/plans", ["owner", "manager", "reception"]);
  const headerMeta = TAB_TITLES[activeTab];

  const primaryTabs: { key: string; label: string; active: boolean; href?: string; tab?: MembersTabId; badge?: string }[] = [
    { key: "directory", label: "Directory", active: activeTab === "directory", tab: "directory" },
    ...(canSeeLeads ? [{ key: "leads", label: "Enquiries", active: false, href: "/leads" }] : []),
    ...(canSeePlans ? [{ key: "plans", label: "Fee Plans", active: false, href: "/plans" }] : []),
    ...(tabs.has("account") ? [{ key: "account", label: "View account", active: activeTab === "account", tab: "account" as const }] : []),
    ...(tabs.has("issues")
      ? [{ key: "issues", label: "Student issues", active: activeTab === "issues", tab: "issues" as const, badge: issuesBadge }]
      : []),
  ];

  const openScoped = (id: MembersTabId) =>
    navigateTab(id, scopedMemberId && (id === "enroll" || id === "account") ? { memberId: scopedMemberId } : undefined);

  return (
    <div className="space-y-5">
      <PageHeader
        title={headerMeta.title}
        subtitle={headerMeta.subtitle}
        backHref={activeTab !== "directory" ? pathname : undefined}
        backLabel="All Students"
        onBack={activeTab !== "directory" ? navigateBack : undefined}
        hideTabs
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === "directory" ? directoryActions : null}
            {!demo && canImport ? (
              <Button asChild variant="secondary" allowOffline>
                <Link href="/members/import">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>Import CSV</span>
                </Link>
              </Button>
            ) : null}
            {actionItems.length > 0 ? (
              <Menu>
                <MenuTrigger>
                  <Button type="button" variant="secondary" allowOffline>
                    <span>Actions</span>
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </MenuTrigger>
                <MenuContent align="end" className="w-64">
                  {actionItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <MenuItem key={item.id} onSelect={() => openScoped(item.id)}>
                        <Icon className="h-4 w-4 shrink-0 text-[var(--color-text-secondary)]" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.badge ? (
                          <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--color-accent-text)] tabular-nums">
                            {item.badge}
                          </span>
                        ) : null}
                      </MenuItem>
                    );
                  })}
                </MenuContent>
              </Menu>
            ) : null}
          </div>
        }
      />

      <nav aria-label="Students workspace sections" className="no-print min-w-0">
        <div ref={tabStripRef} className="tab-bar scroll-fade scrollbar-none flex-nowrap overflow-x-auto">
          {primaryTabs.map((item) =>
            item.href ? (
              <Link key={item.key} href={item.href} className="tab-link shrink-0">
                {item.label}
              </Link>
            ) : (
              <button
                key={item.key}
                type="button"
                aria-current={item.active ? "page" : undefined}
                onClick={() => item.tab && openScoped(item.tab)}
                className="tab-link shrink-0"
              >
                <span>{item.label}</span>
                {item.badge ? (
                  <>
                    {" "}
                    <span className="rounded-md bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--color-accent-text)] tabular-nums">
                      {item.badge}
                    </span>
                  </>
                ) : null}
              </button>
            ),
          )}
        </div>
      </nav>

      <div className="w-full min-w-0 space-y-6">
        {activeTab === "directory" ? directoryContent : null}

        {activeTab === "add" ? (
          <MemberAddWorkspace
            onCreated={(created) => navigateTab("account", { memberId: created.id })}
            onSelectExisting={(memId, action) =>
              navigateTab(action, action === "enroll" ? { memberId: memId, step: "enroll" } : { memberId: memId })
            }
            onCancel={navigateBack}
          />
        ) : null}

        {activeTab === "enroll" ? (
          <MemberEnrollReceiptPanel
            initialMemberId={scopedMemberId}
            initialStep={scopedStep}
            onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
            onBack={navigateBack}
          />
        ) : null}

        {activeTab === "attendance" ? (
          <MemberAttendancePanel onOpenAccount={(memId) => navigateTab("account", { memberId: memId })} />
        ) : null}

        {activeTab === "renewals" ? (
          <MemberRenewalsPanel
            onOpenEnrollForMember={(memId) => navigateTab("enroll", { memberId: memId })}
            onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
          />
        ) : null}

        {activeTab === "account" ? (
          <MemberAccountPanel
            initialMemberId={scopedMemberId}
            onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId })}
          />
        ) : null}

        {activeTab === "issues" ? (
          <MemberIssuesPanel
            onCollectForMember={(memId) => navigateTab("enroll", { memberId: memId })}
            onOpenAccount={(memId) => navigateTab("account", { memberId: memId })}
          />
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* SERVER MODE DIRECTORY + HUB WRAPPER                                        */
/* -------------------------------------------------------------------------- */

interface ServerMemberSummary {
  id: string;
  memberCode: string;
  displayName: string;
  phone: string | null;
  accessStatus: DerivedMemberStatus;
  version: number;
}

interface ServerMemberDetail {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  accessStatus: DerivedMemberStatus;
  outstandingMinor: number;
  currency: string;
}

interface ServerTrainerOption {
  id: string;
  name: string;
}

function ServerMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { branchId, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const memView = getSectionView("members");

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatus = searchParams.get("status") ?? memView.defaultFilter ?? "all";
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setSearchInput(urlQuery);
  }
  const [items, setItems] = useState<ServerMemberSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [previewMember, setPreviewMember] = useState<ServerMemberDetail | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badges, setBadges] = useState<{ renewals?: string; issues?: string }>({});

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void Promise.all([
      apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers"),
      apiFetch<{ renewalsDueCount?: number; openInvoicesCount?: number }>("/api/v1/overview").catch(() => ({
        data: { renewalsDueCount: undefined, openInvoicesCount: undefined },
      })),
    ])
      .then(([tr, ov]) => {
        if (!active) return;
        setTrainers(tr.data.items);
        setBadges({
          renewals: ov.data.renewalsDueCount && ov.data.renewalsDueCount > 0 ? String(ov.data.renewalsDueCount) : undefined,
          issues: ov.data.openInvoicesCount && ov.data.openInvoicesCount > 0 ? String(ov.data.openInvoicesCount) : undefined,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", String(memView.pageSize));

    void apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setNextCursor(data.nextCursor);
        setError(null);
        setLoadingList(false);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiProblemError ? err.message : "Failed to load students.");
          setLoadingList(false);
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, memView.pageSize, urlQuery, urlStatus, urlTrainer, urlRenewalDue]);

  useEffect(() => {
    if (!authenticated || !previewId) {
      return;
    }
    let active = true;
    void apiFetch<ServerMemberDetail>(`/api/v1/members/${previewId}`)
      .then(({ data }) => {
        if (active) {
          setPreviewMember(data);
          setPreviewError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setPreviewMember(null);
          setPreviewError(err instanceof ApiProblemError ? err.message : "Unable to load student preview.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, previewId]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const qs = new URLSearchParams();
    if (urlQuery.trim()) qs.set("q", urlQuery.trim());
    if (urlStatus !== "all") qs.set("status", urlStatus);
    if (urlTrainer !== "all") qs.set("trainerId", urlTrainer);
    if (urlRenewalDue) qs.set("renewalDue", "true");
    qs.set("limit", String(memView.pageSize));
    qs.set("cursor", nextCursor);
    try {
      const { data } = await apiFetch<{ items: ServerMemberSummary[]; nextCursor: string | null }>(`/api/v1/members?${qs.toString()}`);
      setItems((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load next page.");
    } finally {
      setLoadingMore(false);
    }
  };

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    setPreviewMember(null);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Students"
      columns={[
        { id: "phone", label: "Phone" },
        { id: "code", label: "Student code" },
        { id: "status", label: "Access status" },
      ]}
      filterOptions={[
        { value: "all", label: "All statuses" },
        { value: "active", label: "Active only" },
        { value: "frozen", label: "Frozen only" },
        { value: "scheduled", label: "Scheduled only" },
        { value: "expired", label: "Expired only" },
        { value: "none", label: "No plan" },
      ]}
      onApplyFilter={(f) => updateFilter("status", f === "all" ? null : f)}
    />
  );

  const directoryContent = (
    <div className="space-y-4">
      <Notice tone="error">{error}</Notice>

      <FilterBar
        active={Boolean(searchInput.trim() || urlStatus !== "all" || urlTrainer !== "all" || urlRenewalDue)}
        onClear={() => {
          setSearchInput("");
          router.push(memView.defaultFilter !== "all" ? `${pathname}?status=all` : pathname);
        }}
      >
        <SearchField
          label="Search students"
          placeholder="Search name, phone, email, or code…"
          value={searchInput}
          onChange={setSearchInput}
        />

        <FilterSelect
          label="Status"
          name="Filter by status"
          value={urlStatus}
          neutral="all"
          onChange={(val) => {
            const next = new URLSearchParams(searchParams.toString());
            if (val === "all" && memView.defaultFilter === "all") next.delete("status");
            else next.set("status", val);
            const qs = next.toString();
            router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
          }}
        >
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="frozen">Frozen</option>
          <option value="scheduled">Scheduled</option>
          <option value="expired">Expired</option>
          <option value="none">No plan</option>
        </FilterSelect>

        <FilterSelect
          label="Instructor"
          name="Filter by instructor"
          value={urlTrainer}
          neutral="all"
          onChange={(val) => updateFilter("trainerId", val)}
        >
          <option value="all">All</option>
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </FilterSelect>

        <FilterCheck
          label="Renewal due (14d)"
          checked={urlRenewalDue}
          onChange={(checked) => updateFilter("renewalDue", checked ? "true" : null)}
        />
      </FilterBar>

      {loadingList && items.length === 0 ? (
        <Card>
          <SkeletonRows label="students" rows={6} avatar />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="No students match"
          description="Try another search or clear the active filters."
        />
      ) : (
        <>
          <TableRegion label="Students table" className="hidden rounded-2xl border border-[var(--color-border)] glass-panel md:block">
            <table className="data-table data-table-flush rounds-top">
              <thead>
                <tr>
                  <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Student</th>
                  {!memView.hiddenColumns.includes("code") ? (
                    <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Code</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("status") ? (
                    <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Status</th>
                  ) : null}
                  <th className={cn("text-right font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((m) => {
                  const cellPad = memView.density === "compact" ? "!py-2" : "!py-3.5";
                  return (
                    <tr key={m.id}>
                      <td className={cellPad}>
                        <div className="flex items-center gap-3">
                          <Avatar name={m.displayName} />
                          <div className="min-w-0">
                            <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                              {m.displayName}
                            </Link>
                            {!memView.hiddenColumns.includes("phone") ? (
                              <p className="text-xs text-[var(--color-text-secondary)]">{m.phone ?? "No phone"}</p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      {!memView.hiddenColumns.includes("code") ? (
                        <td className={cn("font-mono text-xs text-[var(--color-text-secondary)]", cellPad)}>{m.memberCode}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("status") ? (
                        <td className={cellPad}>
                          <MemberStatusBadge status={m.accessStatus} />
                        </td>
                      ) : null}
                      <td className={cn("text-right", cellPad)}>
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                          >
                            Quick view
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>

          <div className="space-y-3 md:hidden">
            {items.map((m) => (
              <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                      {m.displayName}
                    </Link>
                    {!memView.hiddenColumns.includes("phone") ? (
                      <p className="truncate text-xs text-[var(--color-text-secondary)]">
                        {!memView.hiddenColumns.includes("code") ? `${m.memberCode} · ` : ""}{m.phone ?? "No phone"}
                      </p>
                    ) : null}
                  </div>
                  {!memView.hiddenColumns.includes("status") ? (
                    <MemberStatusBadge status={m.accessStatus} />
                  ) : null}
                </div>
                <div className="flex items-center justify-between border-t border-[var(--color-border)] pt-2 text-xs">
                  <Link
                    href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                    className="font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-accent-text)]"
                  >
                    Account
                  </Link>
                  <button
                    type="button"
                    onClick={() => openPreview(m.id)}
                    className="min-h-11 px-2 font-medium text-[var(--color-accent-text)]"
                  >
                    Quick view
                  </button>
                </div>
              </Card>
            ))}
          </div>

          <ListFooter
            shown={items.length}
            hasMore={Boolean(nextCursor)}
            loading={loadingMore}
            onMore={() => void loadMore()}
            label="Load more"
          />
        </>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/40" />
          <Dialog.Content
            aria-label="Student quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)] shadow-xl"
          >
            <Dialog.Description className="sr-only">
              Student quick view showing profile status, enrolment details, and balance summary.
            </Dialog.Description>
            {previewMember && previewMember.id === previewId ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={previewMember.accessStatus} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Phone</span>
                    <span className="truncate">{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Email</span>
                    <span className="truncate">{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(previewMember.outstandingMinor, previewMember.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild variant="secondary" className="flex-1">
                    <Link href={`${pathname}?tab=enroll&memberId=${encodeURIComponent(previewMember.id)}`}>
                      Collect / Enrol
                    </Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-3">
                  <Dialog.Title className="text-base font-bold">Student preview</Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>
                {previewError ? (
                  <Notice tone="error">{previewError}</Notice>
                ) : (
                  <SkeletonLines label="Loading student preview" lines={4} />
                )}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );

  return (
    <MembersHubFrame
      demo={false}
      directoryActions={directoryActions}
      directoryContent={directoryContent}
      renewalsBadge={badges.renewals}
      issuesBadge={badges.issues}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* DEMO MODE DIRECTORY + HUB WRAPPER                                          */
/* -------------------------------------------------------------------------- */

function DemoMembersContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { prefs } = useCustomization();
  const memView = prefs.views.members;
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getCurrentTrainerForMember,
    getInvoiceOutstandingMinor,
  } = useDemoStore();

  const urlQuery = searchParams.get("q") ?? "";
  const urlStatusParam = searchParams.get("status");
  const defaultMemFilter = memView.defaultFilter;
  const urlStatus = useMemo(
    () => (urlStatusParam ?? defaultMemFilter ?? "all") as DerivedMemberStatus | "all",
    [urlStatusParam, defaultMemFilter],
  );
  const urlTrainer = searchParams.get("trainerId") ?? "all";
  const urlRenewalDue = searchParams.get("renewalDue") === "true";
  const previewId = searchParams.get("preview");

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setSearchInput(urlQuery);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput === urlQuery) return;
      const next = new URLSearchParams(searchParams.toString());
      if (searchInput.trim()) next.set("q", searchInput.trim());
      else next.delete("q");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, urlQuery, pathname, router, searchParams]);

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (value && value !== "all" && value !== "false") next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openPreview = (memberId: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("preview", memberId);
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const closePreview = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("preview");
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const filtered = useMemo(() => {
    const q = urlQuery.trim().toLowerCase();
    return state.members.filter((m) => {
      if (m.status === "anonymized") return false;
      const derived = getDerivedMemberStatus(m.id);
      if (urlStatus !== "all" && derived !== urlStatus) return false;

      const trainer = getCurrentTrainerForMember(m.id);
      if (urlTrainer !== "all" && trainer?.id !== urlTrainer) return false;

      if (urlRenewalDue) {
        const ms = getMemberActiveMembership(m.id);
        if (!ms) return false;
        const delta = diffDaysIso(ms.endDate, state.todayGymDay);
        if (delta < -14 || delta > 14) return false;
      }

      if (!q) return true;
      return (
        `${m.firstName} ${m.lastName}`.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (m.phone ?? "").toLowerCase().includes(q) ||
        (m.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    state.members,
    state.todayGymDay,
    urlQuery,
    urlStatus,
    urlTrainer,
    urlRenewalDue,
    getDerivedMemberStatus,
    getCurrentTrainerForMember,
    getMemberActiveMembership,
  ]);

  const demoRenewalsCount = useMemo(
    () =>
      state.memberships.filter((ms) => {
        if (ms.status === "cancelled" || ms.status === "scheduled") return false;
        if (state.memberships.some((other) => other.previousMembershipId === ms.id)) return false;
        return Math.abs(diffDaysIso(ms.endDate, state.todayGymDay)) <= 14;
      }).length,
    [state.memberships, state.todayGymDay],
  );

  const demoOpenInvoicesCount = useMemo(
    () => state.invoices.filter((i) => i.status !== "void" && getInvoiceOutstandingMinor(i.id) > 0).length,
    [getInvoiceOutstandingMinor, state.invoices],
  );

  const previewMember = previewId ? state.members.find((m) => m.id === previewId) ?? null : null;

  const directoryActions = (
    <ViewCustomizer
      sectionKey="members"
      title="Students"
      columns={[
        { id: "phone", label: "Phone & code" },
        { id: "status", label: "Access status" },
        { id: "membershipEnd", label: "Enrolment end" },
        { id: "trainer", label: "Instructor" },
        { id: "outstanding", label: "Outstanding" },
      ]}
      filterOptions={[
        { value: "all", label: "All statuses" },
        { value: "active", label: "Active only" },
        { value: "frozen", label: "Frozen only" },
        { value: "scheduled", label: "Scheduled only" },
        { value: "expired", label: "Expired only" },
        { value: "none", label: "No plan" },
      ]}
      onApplyFilter={(f) => updateFilter("status", f === "all" ? null : f)}
    />
  );

  const directoryContent = (
    <div className="space-y-4">
      <FilterBar
        active={Boolean(searchInput.trim() || urlStatus !== "all" || urlTrainer !== "all" || urlRenewalDue)}
        onClear={() => {
          setSearchInput("");
          router.push(memView.defaultFilter !== "all" ? `${pathname}?status=all` : pathname);
        }}
      >
        <SearchField
          label="Search students"
          placeholder="Search name, phone, email, or code…"
          value={searchInput}
          onChange={setSearchInput}
        />

        <FilterSelect
          label="Status"
          name="Filter by status"
          value={urlStatus}
          neutral="all"
          onChange={(val) => {
            const next = new URLSearchParams(searchParams.toString());
            if (val === "all" && memView.defaultFilter === "all") next.delete("status");
            else next.set("status", val);
            const qs = next.toString();
            router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
          }}
        >
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="frozen">Frozen</option>
          <option value="scheduled">Scheduled</option>
          <option value="expired">Expired</option>
          <option value="none">No plan</option>
        </FilterSelect>

        <FilterSelect
          label="Instructor"
          name="Filter by instructor"
          value={urlTrainer}
          neutral="all"
          onChange={(val) => updateFilter("trainerId", val)}
        >
          <option value="all">All</option>
          {state.trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </FilterSelect>

        <FilterCheck
          label="Renewal due (14d)"
          checked={urlRenewalDue}
          onChange={(checked) => updateFilter("renewalDue", checked ? "true" : null)}
        />
      </FilterBar>

      {filtered.length === 0 ? (
        <EmptyState
          title="No students match"
          description="Try another search or clear the active filters."
        />
      ) : (
        <>
          <TableRegion label="Students table" className="hidden rounded-2xl border border-[var(--color-border)] glass-panel md:block">
            <table className="data-table data-table-flush rounds-top">
              <thead>
                <tr>
                  <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Student</th>
                  {!memView.hiddenColumns.includes("status") ? (
                    <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Status</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("membershipEnd") ? (
                    <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Enrolment end</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("trainer") ? (
                    <th className={cn("font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Instructor</th>
                  ) : null}
                  {!memView.hiddenColumns.includes("outstanding") ? (
                    <th className={cn("text-right font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Outstanding</th>
                  ) : null}
                  <th className={cn("text-right font-medium", memView.density === "compact" ? "!py-2" : "!py-3")}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, memView.pageSize).map((m) => {
                  const status = getDerivedMemberStatus(m.id);
                  const ms = getMemberActiveMembership(m.id);
                  const trainer = getCurrentTrainerForMember(m.id);
                  const outstanding = getMemberOutstandingMinor(m.id);
                  const cellPad = memView.density === "compact" ? "!py-2" : "!py-3.5";
                  return (
                    <tr key={m.id}>
                      <td className={cellPad}>
                        <div className="flex items-center gap-3">
                          <Avatar name={`${m.firstName} ${m.lastName}`} />
                          <div className="min-w-0">
                            <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)] hover:underline">
                              {m.firstName} {m.lastName}
                            </Link>
                            {!memView.hiddenColumns.includes("phone") ? (
                              <p className="text-xs text-[var(--color-text-secondary)]">
                                {m.memberCode} · {m.phone ?? "No phone"}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      {!memView.hiddenColumns.includes("status") ? (
                        <td className={cellPad}>
                          <MemberStatusBadge status={status} />
                        </td>
                      ) : null}
                      {!memView.hiddenColumns.includes("membershipEnd") ? (
                        <td className={cn("tabular-nums text-xs", cellPad)}>{ms ? `${ms.startDate} – ${ms.endDate}` : "—"}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("trainer") ? (
                        <td className={cn("text-xs", cellPad)}>{trainer?.name ?? "Unassigned"}</td>
                      ) : null}
                      {!memView.hiddenColumns.includes("outstanding") ? (
                        <td className={cn("tabular-nums text-right font-medium", cellPad)}>
                          {formatMoneyMinor(outstanding, state.branch.currency)}
                        </td>
                      ) : null}
                      <td className={cn("text-right", cellPad)}>
                        <div className="inline-flex items-center justify-end gap-2">
                          <Link
                            href={`${pathname}?tab=account&memberId=${encodeURIComponent(m.id)}`}
                            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-bg-subtle)]"
                          >
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => openPreview(m.id)}
                            className="min-h-11 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
                          >
                            Quick view
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>

          <div className="space-y-3 md:hidden">
            {filtered.slice(0, memView.pageSize).map((m) => {
              const status = getDerivedMemberStatus(m.id);
              const outstanding = getMemberOutstandingMinor(m.id);
              return (
                <Card key={m.id} className={memView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/members/${m.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                        {m.firstName} {m.lastName}
                      </Link>
                      {!memView.hiddenColumns.includes("phone") ? (
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">
                          {m.memberCode} · {m.phone ?? "No phone"}
                        </p>
                      ) : null}
                    </div>
                    {!memView.hiddenColumns.includes("status") ? <MemberStatusBadge status={status} /> : null}
                  </div>
                  <div className="flex items-center justify-between border-t border-[var(--color-border)] pt-2 text-xs">
                    {!memView.hiddenColumns.includes("outstanding") ? (
                      <span className="tabular-nums">
                        Balance: <strong>{formatMoneyMinor(outstanding, state.branch.currency)}</strong>
                      </span>
                    ) : <span />}
                    <button
                      type="button"
                      onClick={() => openPreview(m.id)}
                      className="min-h-11 px-2 font-medium text-[var(--color-accent-text)]"
                    >
                      Quick view
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
          {filtered.length > memView.pageSize ? (
            <p className="text-center text-xs text-[var(--color-text-secondary)]">
              Showing {memView.pageSize} of {filtered.length} matching students (adjust limit in Customize).
            </p>
          ) : null}
        </>
      )}

      <Dialog.Root open={Boolean(previewId)} onOpenChange={(open) => !open && closePreview()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]/40" />
          <Dialog.Content
            aria-label="Student quick view"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[var(--color-border)] glass-popover p-5 text-[var(--color-text-primary)] shadow-xl"
          >
            <Dialog.Description className="sr-only">
              Student quick view showing profile status, enrolment details, and balance summary.
            </Dialog.Description>
            {previewMember ? (
              <>
                <div className="flex items-start justify-between border-b border-[var(--color-border)] pb-3">
                  <div>
                    <Dialog.Title className="text-lg font-bold">
                      {previewMember.firstName} {previewMember.lastName}
                    </Dialog.Title>
                    <p className="text-xs text-[var(--color-text-secondary)]">{previewMember.memberCode}</p>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Access status</span>
                    <MemberStatusBadge status={getDerivedMemberStatus(previewMember.id)} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Phone</span>
                    <span className="truncate">{previewMember.phone ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Email</span>
                    <span className="truncate">{previewMember.email ?? "—"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="shrink-0 text-[var(--color-text-secondary)]">Outstanding balance</span>
                    <span className="tabular-nums font-semibold">
                      {formatMoneyMinor(getMemberOutstandingMinor(previewMember.id), state.branch.currency)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4">
                  <Button asChild variant="secondary" className="flex-1">
                    <Link href={`${pathname}?tab=enroll&memberId=${encodeURIComponent(previewMember.id)}`}>
                      Collect / Enrol
                    </Link>
                  </Button>
                  <Button asChild className="flex-1">
                    <Link href={`/members/${previewMember.id}`}>Open full profile</Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-3">
                  <Dialog.Title className="text-base font-bold">Student not found</Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close drawer"
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-[var(--color-bg-subtle)]"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>
                <p className="text-sm text-[var(--color-text-secondary)]">
                  The requested student preview could not be found in this demo workspace.
                </p>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );

  return (
    <MembersHubFrame
      demo={true}
      directoryActions={directoryActions}
      directoryContent={directoryContent}
      renewalsBadge={demoRenewalsCount > 0 ? String(demoRenewalsCount) : undefined}
      issuesBadge={demoOpenInvoicesCount > 0 ? String(demoOpenInvoicesCount) : undefined}
    />
  );
}

export default function MembersPage() {
  const demo = isDemoMode();
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading students...</p>}>
      {demo ? <DemoMembersContent /> : <ServerMembersContent />}
    </Suspense>
  );
}
