"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Avatar } from "@/components/ui/avatar";
import { EditableArea, useEditMode } from "@/components/ui/edit-mode";
import { EmptyState } from "@/components/ui/empty-state";
import { FormSheet } from "@/components/ui/form-sheet";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonLines } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface LeadDetail {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  source: string;
  stage: string;
  trialAt: string | null;
  followUpOn: string | null;
  lostReason: string | null;
  convertedMemberId: string | null;
  version: number;
  activities: { id: string; type: string; note: string; occurredAt: string }[];
  matchingExistingMembers: { id: string; memberCode: string; displayName: string }[];
}

export default function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [nextStage, setNextStage] = useState("contacted");
  const [lostReason, setLostReason] = useState("");
  const [trialAt, setTrialAt] = useState("");
  const [actType, setActType] = useState("call");
  const [actNote, setActNote] = useState("");
  const [confirmMatchOpen, setConfirmMatchOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editMode = useEditMode(false, () => {
    setLostReason("");
    setTrialAt("");
  });

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<LeadDetail>(`/api/v1/leads/${id}`);
      setLead(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load lead.");
    }
  }, [apiFetch, authenticated, demo, id]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<LeadDetail>(`/api/v1/leads/${id}`)
      .then(({ data }) => {
        if (active) setLead(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Lead not found.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo, id]);

  const allowedStages =
    lead?.stage === "new"
      ? ["contacted", "lost"]
      : lead?.stage === "contacted"
        ? ["trial_booked", "lost"]
        : lead?.stage === "trial_booked"
          ? ["trial_booked", "lost"]
          : lead?.stage === "lost"
            ? ["contacted", "trial_booked"]
            : [];
  const resolvedNextStage = allowedStages.includes(nextStage) ? nextStage : (allowedStages[0] ?? "contacted");

  const handleStageChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/v1/leads/${id}/stage`, {
        method: "POST",
        body: {
          stage: resolvedNextStage,
          lostReason: resolvedNextStage === "lost" ? lostReason.trim() : null,
          trialAt: resolvedNextStage === "trial_booked" && trialAt ? new Date(trialAt).toISOString() : null,
        },
      });
      setLostReason("");
      editMode.finish();
      setToast(`Stage moved to ${resolvedNextStage.replaceAll("_", " ")}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to transition lead stage.");
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    setActivityError(null);
    try {
      await apiFetch(`/api/v1/leads/${id}/activities`, {
        method: "POST",
        body: { type: actType, note: actNote.trim() },
      });
      setActNote("");
      setActivityOpen(false);
      setToast("Activity logged.");
      await load();
    } catch (err) {
      setActivityError(err instanceof ApiProblemError ? err.message : "Failed to log activity.");
    }
  };

  const handleConvert = async (confirmExistingMemberId: string | null) => {
    setError(null);
    try {
      const { data } = await apiFetch<{ memberId: string; linkedExisting: boolean }>(`/api/v1/leads/${id}/convert`, {
        method: "POST",
        idempotencyKey: `conv-${id}-${confirmExistingMemberId ?? "new"}`,
        body: { confirmExistingMemberId, planVersionId: null, startDate: null },
      });
      setConfirmMatchOpen(false);
      setToast(
        data.linkedExisting
          ? "Lead linked to existing student record."
          : "Lead converted cleanly to a new student record.",
      );
      await load();
    } catch (err) {
      if (err instanceof ApiProblemError && err.status === 409 && lead?.matchingExistingMembers.length) {
        setConfirmMatchOpen(true);
      } else {
        setError(err instanceof ApiProblemError ? err.message : "Failed to convert lead.");
      }
    }
  };

  if (demo) {
    return (
      <Card>
        <CardTitle>Lead Detail (Demo)</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Lead conversion runs in server mode.</p>
      </Card>
    );
  }

  if (!lead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Lead Detail" backHref="/leads" backLabel="Leads" />
        {error ? <Notice tone="error">{error}</Notice> : <SkeletonLines label="Loading lead" />}
      </div>
    );
  }

  const matchedMember = lead.matchingExistingMembers[0] ?? null;
  const allowedNextStages: Array<{ value: string; label: string }> =
    lead.stage === "new"
      ? [
          { value: "contacted", label: "Contacted" },
          { value: "lost", label: "Lost" },
        ]
      : lead.stage === "contacted"
        ? [
            { value: "trial_booked", label: "Trial booked" },
            { value: "lost", label: "Lost" },
          ]
        : lead.stage === "trial_booked" || lead.stage === "lost"
          ? [
              ...(lead.stage === "lost" ? [{ value: "contacted", label: "Contacted" }] : []),
              { value: "trial_booked", label: "Trial booked" },
              ...(lead.stage !== "lost" ? [{ value: "lost", label: "Lost" }] : []),
            ]
          : [];
  const effectiveNextStage = allowedNextStages.some((s) => s.value === nextStage)
    ? nextStage
    : (allowedNextStages[0]?.value ?? "");

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${lead.firstName} ${lead.lastName}`}
        subtitle={`${lead.phone}${lead.email ? ` · ${lead.email}` : ""} · Source: ${lead.source}`}
        backHref="/leads"
        backLabel="Leads"
        status={
          <StatusBadge
            tone={lead.stage === "won" ? "active" : lead.stage === "lost" ? "danger" : "scheduled"}
            label={lead.stage.replaceAll("_", " ")}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {allowedNextStages.length > 0 ? (
              <Button type="button" variant="secondary" onClick={() => editMode.request(!editMode.on)}>
                {editMode.on ? "Close stage editor" : "Change stage"}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={() => { setActivityError(null); setActivityOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Log activity</span>
            </Button>
          </div>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      {allowedNextStages.length > 0 ? (
        <EditableArea mode={editMode}>
          <Card>
            <CardTitle className="mb-3">Transition Stage</CardTitle>
            <form onSubmit={handleStageChange} className="space-y-3">
              <div>
                <label htmlFor="stage-sel" className="mb-1 block text-xs font-medium">
                  Target stage
                </label>
                <select
                  id="stage-sel"
                  value={effectiveNextStage}
                  onChange={(e) => setNextStage(e.target.value)}
                  className="field"
                >
                  {allowedNextStages.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              {effectiveNextStage === "trial_booked" ? (
                <div>
                  <label htmlFor="trial-at" className="mb-1 block text-xs font-medium">
                    Trial appointment date/time
                  </label>
                  <input
                    id="trial-at"
                    type="datetime-local"
                    value={trialAt}
                    onChange={(e) => setTrialAt(e.target.value)}
                    className="field"
                  />
                </div>
              ) : null}
              {effectiveNextStage === "lost" ? (
                <div>
                  <label htmlFor="lost-reason" className="mb-1 block text-xs font-medium">
                    Lost reason <RequiredMark />
                  </label>
                  <input
                    id="lost-reason"
                    required
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="field"
                  />
                </div>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => editMode.request(false)}>
                  Cancel
                </Button>
                <Button type="submit">Update stage</Button>
              </div>
            </form>
          </Card>
        </EditableArea>
      ) : null}

      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Avatar name={`${lead.firstName} ${lead.lastName}`} />
          <div>
            <CardTitle>{lead.convertedMemberId ? "Converted to Student" : "Convert to Student"}</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {lead.convertedMemberId
                ? "This enquiry is linked to a student record."
                : matchedMember
                  ? `Existing student phone match detected: ${matchedMember.displayName} (${matchedMember.memberCode}).`
                  : "Creates a new active student record atomically."}
            </p>
          </div>
        </div>
        {lead.convertedMemberId ? (
          <Button asChild>
            <Link href={`/members/${lead.convertedMemberId}`}>Open student profile</Link>
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() => {
              if (matchedMember) setConfirmMatchOpen(true);
              else void handleConvert(null);
            }}
          >
            {matchedMember ? `Link to ${matchedMember.memberCode}` : "Convert lead"}
          </Button>
        )}
      </Card>

      <Card>
        <CardTitle className="mb-3">Activity Timeline</CardTitle>
        {lead.activities.length === 0 ? (
          <EmptyState
            title="No activities logged yet"
            description="Record calls, studio visits, or messages to keep the enquiry timeline up to date."
          />
        ) : (
          <ul className="space-y-2 text-sm">
            {lead.activities.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--color-border)] pb-2 last:border-b-0">
                <div>
                  <span className="font-semibold capitalize">{a.type.replaceAll("_", " ")}: </span>
                  <span>{a.note}</span>
                </div>
                <span className="font-mono text-xs tabular-nums text-[var(--color-text-secondary)]">
                  {a.occurredAt.slice(0, 19).replace("T", " ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <FormSheet
        open={activityOpen}
        onOpenChange={setActivityOpen}
        title="Log activity"
        description="Draft stays saved if you close this panel."
        error={activityError}
      >
        <form onSubmit={handleAddActivity} className="space-y-3">
          <div>
            <label htmlFor="act-type" className="mb-1 block text-xs font-medium">
              Activity type
            </label>
            <select
              id="act-type"
              value={actType}
              onChange={(e) => setActType(e.target.value)}
              className="field"
            >
              <option value="call">Phone call</option>
              <option value="visit">Academy visit</option>
              <option value="message">Message</option>
            </select>
          </div>
          <div>
            <label htmlFor="act-note" className="mb-1 block text-xs font-medium">
              Note <RequiredMark />
            </label>
            <input
              id="act-note"
              required
              value={actNote}
              onChange={(e) => setActNote(e.target.value)}
              className="field"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setActivityOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add activity</Button>
          </div>
        </form>
      </FormSheet>

      {matchedMember ? (
        <ConfirmDialog
          open={confirmMatchOpen}
          onOpenChange={setConfirmMatchOpen}
          title="Existing student phone match"
          description={`Phone ${lead.phone} already belongs to ${matchedMember.displayName} (${matchedMember.memberCode}).`}
          consequence="Confirming links this lead to the existing student without creating a duplicate student record."
          confirmLabel={`Link lead to ${matchedMember.memberCode}`}
          destructive={false}
          onConfirm={() => void handleConvert(matchedMember.id)}
        />
      ) : null}
    </div>
  );
}
