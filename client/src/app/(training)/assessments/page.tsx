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

interface ConsentRow {
  id: string;
  purpose: string;
  evidenceNote: string;
  grantedAt: string;
  withdrawnAt: string | null;
}

interface AssessmentRow {
  id: string;
  assessedOn: string;
  measuresJson: string;
  notes: string | null;
  consentId: string;
}

function renderMeasures(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length === 0) return <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Erased / empty</p>;
      return (
        <div className="mt-2 flex flex-wrap gap-2">
          {entries.map(([k, v]) => (
            <span key={k} className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 py-1 text-xs">
              <span className="font-medium text-[var(--color-text-secondary)]">{k}:</span>{" "}
              <strong className="tabular-nums text-[var(--color-text-primary)]">{String(v ?? "—")}</strong>
            </span>
          ))}
        </div>
      );
    }
  } catch {
    // fallback below
  }
  return <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{raw}</p>;
}

function AssessmentsContent() {
  const searchParams = useSearchParams();
  const requestedMemberId = searchParams.get("memberId");
  const demo = isDemoMode();
  const { user, authenticated, apiFetch } = useSession();
  const { prefs } = useCustomization();
  const asmView = prefs.views.assessments;
  const [filterOverride, setFilterOverride] = useState<string | null>(null);
  const assessmentFilter = filterOverride ?? asmView.defaultFilter;
  const [members, setMembers] = useState<MemberChoice[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [hasActiveConsent, setHasActiveConsent] = useState(false);
  const [consents, setConsents] = useState<ConsentRow[]>([]);
  const [items, setItems] = useState<AssessmentRow[]>([]);
  const [disclaimer, setDisclaimer] = useState(
    "Practice plans and skill reviews are dance training notes only. They are not medical or nutrition advice.",
  );

  const [evidenceNote, setEvidenceNote] = useState("");
  const [measuresJson, setMeasuresJson] = useState('{"weightKg":70}');
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false);
  const [reviewSheetError, setReviewSheetError] = useState<string | null>(null);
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

  const loadData = useCallback(async () => {
    if (demo || !authenticated || !selectedMemberId) return;
    try {
      const [{ data: asm }, { data: cns }] = await Promise.all([
        apiFetch<{ hasActiveConsent: boolean; disclaimer: string; items: AssessmentRow[] }>(
          `/api/v1/members/${selectedMemberId}/assessments`,
        ),
        apiFetch<{ items: ConsentRow[] }>(`/api/v1/members/${selectedMemberId}/consents`),
      ]);
      setHasActiveConsent(asm.hasActiveConsent);
      if (asm.disclaimer) setDisclaimer(asm.disclaimer);
      setItems(asm.items);
      setConsents(cns.items);
      setError(null);
    } catch (err) {
      setItems([]);
      setError(err instanceof ApiProblemError ? err.message : "Skill reviews unavailable.");
    }
  }, [apiFetch, authenticated, demo, selectedMemberId]);

  useEffect(() => {
    if (demo || !authenticated || !selectedMemberId) return;
    let active = true;
    Promise.all([
      apiFetch<{ hasActiveConsent: boolean; disclaimer: string; items: AssessmentRow[] }>(
        `/api/v1/members/${selectedMemberId}/assessments`,
      ),
      apiFetch<{ items: ConsentRow[] }>(`/api/v1/members/${selectedMemberId}/consents`),
    ])
      .then(([{ data: asm }, { data: cns }]) => {
        if (!active) return;
        setHasActiveConsent(asm.hasActiveConsent);
        if (asm.disclaimer) setDisclaimer(asm.disclaimer);
        setItems(asm.items);
        setConsents(cns.items);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setItems([]);
        setError(err instanceof ApiProblemError ? err.message : "Assessments unavailable.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, selectedMemberId]);

  const handleGrantConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/members/${selectedMemberId}/consents`, {
        method: "POST",
        body: { purpose: "assessments", evidenceNote: evidenceNote.trim() },
      });
      setEvidenceNote("");
      setToast("Skill review consent recorded.");
      await loadData();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to record consent.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawConsent = async (consentId: string) => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/consents/${consentId}/withdraw`, { method: "POST", body: {} });
      setToast("Consent withdrawn. New skill reviews are blocked.");
      await loadData();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to withdraw consent.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId || submitting) return;
    setReviewSheetError(null);
    try {
      const parsed = JSON.parse(measuresJson.trim()) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setReviewSheetError('Measures JSON must be a JSON object, e.g. {"weightKg":70}.');
        return;
      }
    } catch {
      setReviewSheetError('Measures JSON must be valid JSON, e.g. {"weightKg":70}.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/members/${selectedMemberId}/assessments`, {
        method: "POST",
        body: { measuresJson: measuresJson.trim(), notes: notes.trim() || null, assessedOn: null },
      });
      setNotes("");
      setReviewSheetOpen(false);
      setToast("Skill review recorded.");
      await loadData();
    } catch (err) {
      setReviewSheetError(err instanceof ApiProblemError ? err.message : "Failed to record skill review.");
    } finally {
      setSubmitting(false);
    }
  };

  const matchingItems = useMemo(
    () => (assessmentFilter === "with_notes" ? items.filter((a) => Boolean(a.notes && a.notes.trim())) : items),
    [assessmentFilter, items],
  );
  const filteredItems = useMemo(
    () => matchingItems.slice(0, asmView.pageSize),
    [asmView.pageSize, matchingItems],
  );

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader title="Skill Reviews" subtitle="Consent-gated grading and skill reviews" />
        <Card>
          <CardTitle>Skill Reviews &amp; Consent (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Consent-gated skill reviews run in server mode.</p>
        </Card>
      </div>
    );
  }

  const filtersActive = assessmentFilter !== "all";
  const clearFilters = () => setFilterOverride("all");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Skill Reviews"
        subtitle="Consent-gated grading and skill reviews (zero-PII audit)"
        actions={
          user?.role === "trainer" && selectedMemberId ? (
            <Button
              type="button"
              disabled={!hasActiveConsent}
              onClick={() => {
                setReviewSheetError(null);
                setReviewSheetOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Record skill review</span>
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
            Skill reviews are strictly restricted to the assigned Instructor and the Student.
          </p>
        </Card>
      ) : (
        <>
          {user.role === "trainer" ? (
            <Card>
              <MemberCombobox
                id="asm-member"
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

          {selectedMemberId ? (
            <Card className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Skill Review Consent</CardTitle>
                <StatusBadge tone={hasActiveConsent ? "active" : "danger"} label={hasActiveConsent ? "Active consent" : "No consent"} />
              </div>

              {user.role === "member" ? (
                <form onSubmit={handleGrantConsent} className="space-y-3">
                  <div>
                    <label htmlFor="cns-note" className="mb-1 block text-xs font-medium">
                      Evidence note <RequiredMark />
                    </label>
                    <input
                      id="cns-note"
                      required
                      value={evidenceNote}
                      onChange={(e) => setEvidenceNote(e.target.value)}
                      placeholder="Signed paper form or portal confirmation"
                      className="field"
                    />
                  </div>
                  <Button type="submit" variant="secondary" loading={submitting}>
                    Grant consent
                  </Button>
                </form>
              ) : (
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Consent is granted or withdrawn directly by the student in their Self-Service Portal.
                </p>
              )}

              {consents.length > 0 ? (
                <ul className="space-y-2 border-t border-[var(--color-border)] pt-3 text-xs">
                  {consents.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-medium">{c.evidenceNote}</p>
                        <p className="text-[var(--color-text-secondary)]">
                          Granted {c.grantedAt.slice(0, 10)}
                          {c.withdrawnAt ? ` · Withdrawn ${c.withdrawnAt.slice(0, 10)}` : ""}
                        </p>
                      </div>
                      {user.role === "member" && !c.withdrawnAt ? (
                        <Button type="button" size="sm" variant="danger" disabled={submitting} onClick={() => void handleWithdrawConsent(c.id)}>
                          Withdraw
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          ) : null}

          <FilterBar
            active={filtersActive}
            onClear={clearFilters}
            view={
              <ViewCustomizer
                sectionKey="assessments"
                title="Skill reviews"
                filterOptions={[
                  { value: "all", label: "All skill reviews" },
                  { value: "with_notes", label: "With instructor notes" },
                ]}
                onApplyFilter={setFilterOverride}
              />
            }
          >
            <FilterSelect
              label="Reviews"
              value={assessmentFilter}
              onChange={setFilterOverride}
             neutral="all">
              <option value="all">All skill reviews</option>
              <option value="with_notes">With instructor notes</option>
            </FilterSelect>
          </FilterBar>

          <Card className="space-y-4">
            <CardTitle>Recorded Skill Reviews</CardTitle>
            {filteredItems.length === 0 ? (
              <NoMatches
                what="skill reviews"
                active={filtersActive}
                onClear={clearFilters}
                empty="No skill reviews recorded yet"
              />
            ) : (
              <div className={asmView.density === "compact" ? "space-y-1.5" : "space-y-2"}>
                {filteredItems.map((a) => (
                  <div key={a.id} className={`rounded-xl border border-[var(--color-border)] text-sm ${asmView.density === "compact" ? "p-2" : "p-3"}`}>
                    <p className="font-mono text-xs font-semibold tabular-nums">{a.assessedOn}</p>
                    {renderMeasures(a.measuresJson)}
                    {a.notes ? <p className="mt-1 text-xs">{a.notes}</p> : null}
                  </div>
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
          </Card>

          {user.role === "trainer" && selectedMemberId ? (
            <FormSheet
              open={reviewSheetOpen}
              onOpenChange={setReviewSheetOpen}
              title="Record skill review"
              description="Draft stays saved if you close this panel."
              error={reviewSheetError}
            >
              <form onSubmit={handleCreateAssessment} className="space-y-3">
                <div>
                  <label htmlFor="asm-measures" className="mb-1 block text-xs font-medium">
                    Measures JSON <RequiredMark />
                  </label>
                  <textarea
                    id="asm-measures"
                    rows={4}
                    value={measuresJson}
                    onChange={(e) => setMeasuresJson(e.target.value)}
                    className="field min-h-24 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="asm-notes" className="mb-1 block text-xs font-medium">
                    Notes
                  </label>
                  <input
                    id="asm-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="field"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <Button type="button" variant="secondary" onClick={() => setReviewSheetOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={!hasActiveConsent} loading={submitting}>
                    Save skill review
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

export default function AssessmentsPage() {
  return (
    <Suspense fallback={null}>
      <AssessmentsContent />
    </Suspense>
  );
}
