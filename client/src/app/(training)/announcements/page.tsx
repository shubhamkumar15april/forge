"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { NoMatches } from "@/components/ui/empty-state";
import { FilterBar, FilterSelect } from "@/components/ui/filter-bar";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonCards } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";
import { can } from "@/lib/access/permissions";

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: "all_staff" | "trainers" | "members";
  publishAt: string;
  expiresAt: string | null;
  version: number;
}

export default function AnnouncementsPage() {
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const annView = prefs.views.announcements;
  const [audienceFilterOverride, setAudienceFilterOverride] = useState<string | null>(null);
  const audienceFilter = audienceFilterOverride ?? annView.defaultFilter;
  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<"all_staff" | "trainers" | "members">("all_staff");
  const [publishAt, setPublishAt] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [expiresAt, setExpiresAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const canManage = can(user, "announcements.manage");

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<{ items: AnnouncementRow[] }>("/api/v1/announcements");
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load announcements.");
    }
  }, [apiFetch, authenticated, demo]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: AnnouncementRow[] }>("/api/v1/announcements")
      .then(({ data }) => {
        if (active) setItems(data.items);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load announcements.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSheetError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/announcements", {
        method: "POST",
        body: {
          title: title.trim(),
          body: body.trim(),
          audience,
          publishAt: new Date(publishAt).toISOString(),
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        },
      });
      setTitle("");
      setBody("");
      setExpiresAt("");
      setSheetOpen(false);
      setToast("Announcement published.");
      await load();
    } catch (err) {
      setSheetError(err instanceof ApiProblemError ? err.message : "Failed to create announcement.");
    } finally {
      setSubmitting(false);
    }
  };

  const matchingItems = useMemo(
    () => (audienceFilter === "all" ? items : items.filter((a) => a.audience === audienceFilter)),
    [audienceFilter, items],
  );
  const filteredItems = useMemo(
    () => matchingItems.slice(0, annView.pageSize),
    [annView.pageSize, matchingItems],
  );

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Announcements" subtitle="Audience-scoped notices and active schedule windows" />
        <Card>
          <CardTitle>Announcements (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Audience-scoped announcements run in server mode.</p>
        </Card>
      </div>
    );
  }

  const filtersActive = audienceFilter !== "all";
  const clearFilters = () => setAudienceFilterOverride("all");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Announcements"
        subtitle="Audience-scoped notices and active schedule windows"
        actions={
          canManage ? (
            <Button type="button" onClick={() => { setSheetError(null); setSheetOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Post announcement</span>
            </Button>
          ) : undefined
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <FilterBar
        active={filtersActive}
        onClear={clearFilters}
        view={
          <ViewCustomizer
            sectionKey="announcements"
            title="Announcements"
            filterOptions={[
              { value: "all", label: "All audiences" },
              { value: "all_staff", label: "All staff" },
              { value: "trainers", label: "Instructors only" },
              { value: "members", label: "Students" },
            ]}
            onApplyFilter={setAudienceFilterOverride}
          />
        }
      >
        <FilterSelect
          label="Audience"
          value={audienceFilter}
          onChange={setAudienceFilterOverride}
         neutral="all">
          <option value="all">All audiences</option>
          <option value="all_staff">All staff</option>
          <option value="trainers">Instructors only</option>
          <option value="members">Students</option>
        </FilterSelect>
      </FilterBar>

      {loading && items.length === 0 ? (
        <SkeletonCards label="Loading announcements" cards={3} />
      ) : filteredItems.length === 0 ? (
        <Card>
          <NoMatches
            what="announcements"
            active={filtersActive}
            onClear={clearFilters}
            empty="No active announcements"
          />
        </Card>
      ) : (
        <div className={annView.density === "compact" ? "space-y-2" : "space-y-3"}>
          {filteredItems.map((a) => (
            <Card key={a.id} className={annView.density === "compact" ? "space-y-1.5 p-3.5" : "space-y-2"}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>{a.title}</CardTitle>
                <StatusBadge tone="scheduled" label={a.audience.replaceAll("_", " ")} />
              </div>
              <p className="text-sm text-[var(--color-text-primary)]">{a.body}</p>
              <p className="text-xs tabular-nums text-[var(--color-text-secondary)]">
                Publish: {a.publishAt.slice(0, 16).replace("T", " ")}
                {a.expiresAt ? ` · Expires: ${a.expiresAt.slice(0, 16).replace("T", " ")}` : ""}
              </p>
            </Card>
          ))}
        </div>
      )}

      <ListFooter
        shown={filteredItems.length}
        total={matchingItems.length}
        hasMore={false}
        onMore={() => {}}
        label="Show more"
      />

      {canManage ? (
        <FormSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Post announcement"
          description="Draft stays saved if you close this panel."
          error={sheetError}
        >
          <form onSubmit={handleCreate} className="space-y-3">
            <div>
              <label htmlFor="ann-title" className="mb-1 block text-xs font-medium">
                Title <RequiredMark />
              </label>
              <input
                id="ann-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="field"
              />
            </div>
            <div>
              <label htmlFor="ann-aud" className="mb-1 block text-xs font-medium">
                Audience
              </label>
              <select
                id="ann-aud"
                value={audience}
                onChange={(e) => setAudience(e.target.value as AnnouncementRow["audience"])}
                className="field"
              >
                <option value="all_staff">All staff</option>
                <option value="trainers">Instructors only</option>
                <option value="members">Students</option>
              </select>
            </div>
            <div>
              <label htmlFor="ann-body" className="mb-1 block text-xs font-medium">
                Message <RequiredMark />
              </label>
              <textarea
                id="ann-body"
                rows={4}
                required
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="field min-h-24"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ann-pub" className="mb-1 block text-xs font-medium">
                  Publish at <RequiredMark />
                </label>
                <input
                  id="ann-pub"
                  type="datetime-local"
                  required
                  value={publishAt}
                  onChange={(e) => setPublishAt(e.target.value)}
                  className="field"
                />
              </div>
              <div>
                <label htmlFor="ann-exp" className="mb-1 block text-xs font-medium">
                  Expires at (optional)
                </label>
                <input
                  id="ann-exp"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="field"
                />
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setSheetOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Publish announcement
              </Button>
            </div>
          </form>
        </FormSheet>
      ) : null}
    </div>
  );
}
