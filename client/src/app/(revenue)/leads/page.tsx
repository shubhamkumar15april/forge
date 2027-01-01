"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { NoMatches } from "@/components/ui/empty-state";
import { FilterBar, FilterCheck, FilterSelect, SearchField } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonRows } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { cn } from "@/lib/utils";

interface LeadRow {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  stage: string;
  followUpOn: string | null;
  convertedMemberId: string | null;
}

const STAGE_TONE: Record<string, "active" | "warning" | "danger" | "neutral" | "scheduled"> = {
  new: "scheduled",
  contacted: "warning",
  trial_booked: "scheduled",
  won: "active",
  lost: "danger",
};

function LeadsPageContent() {
  const demo = isDemoMode();
  const searchParams = useSearchParams();
  const { authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const leadView = prefs.views.leads;
  const defaultStageFilter = leadView.defaultFilter;
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [funnel, setFunnel] = useState<Record<string, number>>({});
  const [manualStageFilter, setManualStageFilter] = useState<string | null>(null);
  const stageFilter = useMemo(
    () => manualStageFilter ?? (defaultStageFilter === "all" ? "" : defaultStageFilter),
    [manualStageFilter, defaultStageFilter],
  );
  const followUpFromUrl = searchParams.get("followUpDue") === "true";
  const [followUpOverride, setFollowUpOverride] = useState<boolean | null>(null);
  const followUpDue = followUpOverride ?? followUpFromUrl;
  const setFollowUpDue = setFollowUpOverride;

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("walk_in");
  const [followUpOn, setFollowUpOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    const qs = new URLSearchParams({ limit: String(leadView.pageSize) });
    if (stageFilter) qs.set("stage", stageFilter);
    if (followUpDue) qs.set("followUpDue", "true");
    if (debouncedSearch) qs.set("q", debouncedSearch);
    try {
      const { data } = await apiFetch<{ items: LeadRow[]; funnel: Record<string, number>; nextCursor?: string | null }>(
        `/api/v1/leads?${qs.toString()}`,
      );
      setLeads(data.items);
      setNextCursor(data.nextCursor ?? null);
      setFunnel(data.funnel);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load leads.");
    }
  }, [apiFetch, authenticated, debouncedSearch, demo, followUpDue, leadView.pageSize, stageFilter]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore || demo || !authenticated) return;
    setLoadingMore(true);
    try {
      const qs = new URLSearchParams({ limit: String(leadView.pageSize), cursor: nextCursor });
      if (stageFilter) qs.set("stage", stageFilter);
      if (followUpDue) qs.set("followUpDue", "true");
      if (debouncedSearch) qs.set("q", debouncedSearch);
      const { data } = await apiFetch<{ items: LeadRow[]; nextCursor?: string | null }>(
        `/api/v1/leads?${qs.toString()}`,
      );
      setLeads((prev) => [...prev, ...data.items]);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load more leads.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    const qs = new URLSearchParams({ limit: String(leadView.pageSize) });
    if (stageFilter) qs.set("stage", stageFilter);
    if (followUpDue) qs.set("followUpDue", "true");
    if (debouncedSearch) qs.set("q", debouncedSearch);
    void apiFetch<{ items: LeadRow[]; funnel: Record<string, number>; nextCursor?: string | null }>(
      `/api/v1/leads?${qs.toString()}`,
    )
      .then(({ data }) => {
        if (!active) return;
        setLeads(data.items);
        setNextCursor(data.nextCursor ?? null);
        setFunnel(data.funnel);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load leads.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, debouncedSearch, demo, followUpDue, leadView.pageSize, stageFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setSheetError(null);
    setCreating(true);
    try {
      await apiFetch("/api/v1/leads", {
        method: "POST",
        body: {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone: phone.trim(),
          email: email.trim() || null,
          source,
          followUpOn: followUpOn.trim() || null,
        },
      });
      setFirstName("");
      setLastName("");
      setPhone("");
      setEmail("");
      setFollowUpOn("");
      setSheetOpen(false);
      setToast("Lead created.");
      await load();
    } catch (err) {
      setSheetError(err instanceof ApiProblemError ? err.message : "Failed to create lead.");
    } finally {
      setCreating(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Enquiries & Trial Classes" subtitle="Track prospective students from first enquiry to enrolment" />
        <Card>
          <CardTitle>Leads CRM (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
            Lead CRM, stage transitions, and atomic conversion are available in server mode.
          </p>
        </Card>
      </div>
    );
  }

  const filtersActive = Boolean(searchQuery.trim() || stageFilter || followUpDue);
  const clearFilters = () => {
    setSearchQuery("");
    setManualStageFilter("");
    setFollowUpDue(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enquiries & Trial Classes"
        subtitle="Track prospective students from first enquiry to enrolment"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => { setSheetError(null); setSheetOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add lead</span>
            </Button>
          </div>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <div className="stat-strip grid-cols-2 sm:grid-cols-5">
        {["new", "contacted", "trial_booked", "won", "lost"].map((st) => (
          <SummaryCard
            key={st}
            label={st.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())}
            value={funnel[st] ?? 0}
            tone={st === "won" ? "success" : st === "lost" ? "danger" : st === "contacted" ? "warning" : "neutral"}
          />
        ))}
      </div>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="leads"
            title="Leads"
            columns={[
              { id: "phone", label: "Phone" },
              { id: "source", label: "Source" },
              { id: "followUpOn", label: "Follow-up date" },
            ]}
            filterOptions={[
              { value: "all", label: "All stages" },
              { value: "new", label: "New leads" },
              { value: "contacted", label: "Contacted" },
              { value: "trial_booked", label: "Trial booked" },
              { value: "won", label: "Won" },
              { value: "lost", label: "Lost" },
            ]}
            onApplyFilter={(f) => setManualStageFilter(f === "all" ? "" : f)}
          />
        }
      >
        <SearchField
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search name, phone, email…"
          label="Search leads"
        />
        <FilterSelect
          label="Stage"
          value={stageFilter}
          onChange={setManualStageFilter}
        >
          <option value="">All stages</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="trial_booked">Trial booked</option>
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </FilterSelect>
        <FilterCheck
          label="Follow-up due"
          checked={followUpDue}
          onChange={setFollowUpDue}
        />
      </FilterBar>

      <Card className="space-y-4">
        <CardTitle>Pipeline</CardTitle>

        {loading && leads.length === 0 ? (
          <SkeletonRows label="Loading leads" rows={5} avatar />
        ) : leads.length === 0 ? (
          <NoMatches
            what="leads"
            active={filtersActive}
            onClear={clearFilters}
            empty="No leads yet"
            more={Boolean(nextCursor)}
          />
        ) : (
          <TableRegion label="Leads pipeline table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Name</th>
                  {!leadView.hiddenColumns.includes("phone") ? <th>Phone</th> : null}
                  {!leadView.hiddenColumns.includes("source") ? <th>Source</th> : null}
                  <th>Stage</th>
                  {!leadView.hiddenColumns.includes("followUpOn") ? <th>Follow-up</th> : null}
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => {
                  const pad = leadView.density === "compact" ? "py-1.5" : "py-2.5";
                  const fullName = `${l.firstName} ${l.lastName}`.trim();
                  return (
                    <tr key={l.id} className="stack-row">
                      <td className={cn("cell-primary", pad)}>
                        <div className="flex items-center gap-2.5">
                          <Avatar name={fullName} />
                          <Link href={`/leads/${l.id}`} className="font-semibold text-[var(--color-accent-text)] hover:underline">
                            {fullName}
                          </Link>
                        </div>
                      </td>
                      {!leadView.hiddenColumns.includes("phone") ? (
                        <td data-label="Phone" className={cn("font-mono text-xs", pad)}>{l.phone}</td>
                      ) : null}
                      {!leadView.hiddenColumns.includes("source") ? (
                        <td data-label="Source" className={cn("capitalize", pad)}>{l.source.replaceAll("_", " ")}</td>
                      ) : null}
                      <td data-label="Stage" className={pad}>
                        <StatusBadge tone={STAGE_TONE[l.stage] ?? "neutral"} label={l.stage.replaceAll("_", " ")} />
                      </td>
                      {!leadView.hiddenColumns.includes("followUpOn") ? (
                        <td data-label="Follow-up" className={cn("text-xs tabular-nums", pad)}>{l.followUpOn ?? "—"}</td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableRegion>
        )}

        <ListFooter
          shown={leads.length}
          hasMore={Boolean(nextCursor)}
          loading={loadingMore}
          onMore={() => void loadMore()}
          label="Load more leads"
        />
      </Card>

      <FormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="Add lead"
        description="Draft stays saved if you close this panel."
        error={sheetError}
      >
        <form onSubmit={handleCreate} className="space-y-3">
          <div>
            <label htmlFor="ld-first" className="mb-1 block text-xs font-medium">
              First name <RequiredMark />
            </label>
            <input
              id="ld-first"
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="ld-last" className="mb-1 block text-xs font-medium">
              Last name <RequiredMark />
            </label>
            <input
              id="ld-last"
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="ld-phone" className="mb-1 block text-xs font-medium">
              Phone (normalized to E.164) <RequiredMark />
            </label>
            <input
              id="ld-phone"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="ld-email" className="mb-1 block text-xs font-medium">
              Email
            </label>
            <input
              id="ld-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="ld-source" className="mb-1 block text-xs font-medium">
              Source
            </label>
            <select
              id="ld-source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="field"
            >
              <option value="walk_in">Walk-in</option>
              <option value="web">Web</option>
              <option value="referral">Referral</option>
              <option value="instagram">Instagram</option>
            </select>
          </div>
          <div>
            <label htmlFor="ld-fu" className="mb-1 block text-xs font-medium">
              Follow-up date
            </label>
            <input
              id="ld-fu"
              type="date"
              value={followUpOn}
              onChange={(e) => setFollowUpOn(e.target.value)}
              className="field"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSheetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create lead
            </Button>
          </div>
        </form>
      </FormSheet>
    </div>
  );
}

export default function LeadsPage() {
  return (
    <Suspense fallback={<SkeletonRows label="Loading leads" rows={5} avatar />}>
      <LeadsPageContent />
    </Suspense>
  );
}
