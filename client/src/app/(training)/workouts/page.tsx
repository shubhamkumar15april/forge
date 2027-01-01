"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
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
import { Toast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { MemberCombobox } from "@/components/members/member-combobox";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { useCustomization } from "@/lib/customization/preferences";
import { isDemoMode } from "@/lib/data/mode";

interface MemberChoice {
  id: string;
  memberCode: string;
  displayName: string;
}

interface WorkoutPlanItem {
  id: string;
  title: string;
  trainerId: string;
  versions: {
    id: string;
    versionNo: number;
    contentJson: string;
    published: boolean;
    publishedAt: string | null;
    createdAt: string;
  }[];
}

function renderWorkoutSummary(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length > 0) {
        return (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {entries.map(([k, v]) => (
              <div key={k} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs">
                <p className="font-semibold text-[var(--color-text-primary)] capitalize">{k.replaceAll("_", " ")}</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">{typeof v === "object" ? JSON.stringify(v) : String(v ?? "—")}</p>
              </div>
            ))}
          </div>
        );
      }
    }
  } catch {
    // plain text fallback below
  }
  return <p className="mt-2 text-xs text-[var(--color-text-secondary)]">{raw}</p>;
}

function WorkoutsContent() {
  const searchParams = useSearchParams();
  const requestedMemberId = searchParams.get("memberId");
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const wrkView = prefs.views.workouts;
  const [planFilterOverride, setPlanFilterOverride] = useState<string | null>(null);
  const planFilter = planFilterOverride ?? wrkView.defaultFilter;
  const [members, setMembers] = useState<MemberChoice[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [plans, setPlans] = useState<WorkoutPlanItem[]>([]);
  const [disclaimer, setDisclaimer] = useState(
    "Practice plans and skill reviews are dance training notes only. They are not medical or nutrition advice.",
  );
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState('{"day1":"Squat 5x5"}');
  const [editPlanId, setEditPlanId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated || !user) return;
    let active = true;
    if (user.role === "member") {
      void apiFetch<{ member: { id: string; memberCode: string; firstName: string; lastName: string } }>("/api/v1/portal/member")
        .then(({ data }) => {
          if (!active) return;
          const choice = { id: data.member.id, memberCode: data.member.memberCode, displayName: `${data.member.firstName} ${data.member.lastName}` };
          setMembers([choice]);
          setSelectedMemberId(choice.id);
        })
        .catch(() => {});
    } else if (user.role === "trainer") {
      void apiFetch<{ assignedMembers: MemberChoice[] }>("/api/v1/portal/trainer")
        .then(({ data }) => {
          if (!active) return;
          setMembers(data.assignedMembers);
          const match = requestedMemberId ? data.assignedMembers.find((m) => m.id === requestedMemberId) : null;
          if (match) setSelectedMemberId(match.id);
          else if (data.assignedMembers[0]) setSelectedMemberId(data.assignedMembers[0].id);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, requestedMemberId, user]);

  const loadPlans = useCallback(async () => {
    if (demo || !authenticated || !selectedMemberId) return;
    try {
      const { data } = await apiFetch<{ items: WorkoutPlanItem[]; disclaimer: string }>(
        `/api/v1/members/${selectedMemberId}/workout-plans`,
      );
      setPlans(data.items);
      if (data.disclaimer) setDisclaimer(data.disclaimer);
      setError(null);
    } catch (err) {
      setPlans([]);
      setError(err instanceof ApiProblemError ? err.message : "Failed to load practice plans.");
    }
  }, [apiFetch, authenticated, demo, selectedMemberId]);

  useEffect(() => {
    if (demo || !authenticated || !selectedMemberId) return;
    let active = true;
    void apiFetch<{ items: WorkoutPlanItem[]; disclaimer: string }>(`/api/v1/members/${selectedMemberId}/workout-plans`)
      .then(({ data }) => {
        if (!active) return;
        setPlans(data.items);
        if (data.disclaimer) setDisclaimer(data.disclaimer);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setPlans([]);
        setError(err instanceof ApiProblemError ? err.message : "Practice plans unavailable.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, selectedMemberId]);

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setCreateError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/members/${selectedMemberId}/workout-plans`, {
        method: "POST",
        body: { title: newTitle.trim(), contentJson: newContent.trim() },
      });
      setNewTitle("");
      setCreateOpen(false);
      setToast("Draft practice plan created.");
      await loadPlans();
    } catch (err) {
      setCreateError(err instanceof ApiProblemError ? err.message : "Failed to create practice plan.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateVersion = async (e: React.FormEvent, planId: string) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/workout-plans/${planId}/versions`, {
        method: "POST",
        body: { contentJson: editContent.trim() },
      });
      setEditPlanId(null);
      setEditContent("");
      setToast("New draft version created without altering published history.");
      await loadPlans();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create version.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublish = async (planId: string, versionId: string) => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/workout-plans/${planId}/versions/${versionId}/publish`, { method: "POST", body: {} });
      setToast("Practice plan version published (immutable).");
      await loadPlans();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to publish version.");
    } finally {
      setSubmitting(false);
    }
  };

  const matchingPlans = useMemo(() => {
    return plans.filter((p) => {
      if (planFilter === "published") return p.versions.some((v) => v.published);
      if (planFilter === "draft") return p.versions.every((v) => !v.published);
      return true;
    });
  }, [planFilter, plans]);
  const filteredPlans = useMemo(
    () => matchingPlans.slice(0, wrkView.pageSize),
    [matchingPlans, wrkView.pageSize],
  );

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Practice Plans" subtitle="Versioned practice plans and choreography notes with published snapshots" />
        <Card>
          <CardTitle>Practice Plans (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Versioned practice plans run in server mode for assigned Instructors and Students.</p>
        </Card>
      </div>
    );
  }

  const filtersActive = planFilter !== "all";
  const clearFilters = () => setPlanFilterOverride("all");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Practice Plans"
        subtitle="Versioned practice plans and choreography notes with published snapshots"
        actions={
          user?.role === "trainer" && selectedMemberId ? (
            <Button type="button" onClick={() => { setCreateError(null); setCreateOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New practice plan</span>
            </Button>
          ) : undefined
        }
      />

      <div role="note" className="rounded-lg border border-[var(--color-info)]/35 bg-[var(--color-info-bg)] p-3 text-xs font-medium text-[var(--color-info-text)]">
        {disclaimer}
      </div>

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      {user?.role !== "trainer" && user?.role !== "member" ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Practice plans are restricted to the assigned Instructor and the Student.
          </p>
        </Card>
      ) : (
        <>
          {user.role === "trainer" ? (
            <Card>
              <MemberCombobox
                id="wrk-member"
                label="Assigned student"
                value={selectedMemberId}
                onChange={(nextId) => setSelectedMemberId(nextId)}
                localOptions={members}
                placeholder={members.length === 0 ? "No assigned students" : "Search assigned student by name or code…"}
                disabled={members.length === 0}
                className="max-w-md"
              />
            </Card>
          ) : null}

          <FilterBar
            active={filtersActive}
            onClear={clearFilters}
            view={
              <ViewCustomizer
                sectionKey="workouts"
                title="Practice Plans"
                filterOptions={[
                  { value: "all", label: "All plans" },
                  { value: "published", label: "Has published version" },
                  { value: "draft", label: "Drafts only" },
                ]}
                onApplyFilter={setPlanFilterOverride}
              />
            }
          >
            <FilterSelect
              label="Status"
              value={planFilter}
              onChange={setPlanFilterOverride}
             neutral="all">
              <option value="all">All plans</option>
              <option value="published">Has published version</option>
              <option value="draft">Drafts only</option>
            </FilterSelect>
          </FilterBar>

          <div className={wrkView.density === "compact" ? "space-y-2.5" : "space-y-4"}>
            {filteredPlans.length === 0 ? (
              <Card>
                <NoMatches
                  what="practice plans"
                  active={filtersActive}
                  onClear={clearFilters}
                  empty="No practice plans yet"
                />
              </Card>
            ) : null}
            {filteredPlans.map((p) => (
              <Card key={p.id} className={wrkView.density === "compact" ? "space-y-2 p-3.5" : "space-y-3"}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{p.title}</CardTitle>
                  {user.role === "trainer" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setEditPlanId((prev) => (prev === p.id ? null : p.id));
                        setEditContent(p.versions.at(-1)?.contentJson ?? "{}");
                      }}
                    >
                      New draft version
                    </Button>
                  ) : null}
                </div>

                {editPlanId === p.id ? (
                  <form onSubmit={(e) => void handleCreateVersion(e, p.id)} className="space-y-2 border-t border-[var(--color-border)] pt-3">
                    <label htmlFor={`wrk-edit-${p.id}`} className="block text-xs font-medium">
                      New version content JSON
                    </label>
                    <textarea
                      id={`wrk-edit-${p.id}`}
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="field min-h-24 font-mono text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" loading={submitting}>
                        Save new draft version
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={submitting}
                        onClick={() => {
                          setEditPlanId(null);
                          setEditContent("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : null}

                <div className="space-y-2">
                  {p.versions.map((v) => (
                    <div key={v.id} className="rounded-xl border border-[var(--color-border)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold">v{v.versionNo}</span>
                          <StatusBadge tone={v.published ? "active" : "warning"} label={v.published ? "Published (immutable)" : "Draft"} />
                        </div>
                        {user.role === "trainer" && !v.published ? (
                          <Button type="button" size="sm" onClick={() => void handlePublish(p.id, v.id)}>
                            Publish v{v.versionNo}
                          </Button>
                        ) : null}
                      </div>
                      {renderWorkoutSummary(v.contentJson)}
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>

          <ListFooter
            shown={filteredPlans.length}
            total={matchingPlans.length}
            hasMore={false}
            onMore={() => {}}
            label="Show more"
          />

          {user.role === "trainer" && selectedMemberId ? (
            <FormSheet
              open={createOpen}
              onOpenChange={setCreateOpen}
              title="Create practice plan (v1 draft)"
              description="Draft stays saved if you close this panel."
              error={createError}
            >
              <form onSubmit={handleCreatePlan} className="space-y-3">
                <div>
                  <label htmlFor="wrk-title" className="mb-1 block text-xs font-medium">
                    Title <RequiredMark />
                  </label>
                  <input
                    id="wrk-title"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="wrk-json" className="mb-1 block text-xs font-medium">
                    Exercises JSON
                  </label>
                  <textarea
                    id="wrk-json"
                    rows={4}
                    value={newContent}
                    onChange={(e) => setNewContent(e.target.value)}
                    className="field min-h-24 font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={submitting}>
                    Create draft plan
                  </Button>
                </div>
              </form>
            </FormSheet>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function WorkoutsPage() {
  return (
    <Suspense fallback={null}>
      <WorkoutsContent />
    </Suspense>
  );
}
