"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TableRegion } from "@/components/ui/table-region";
import { Toast } from "@/components/ui/toast";
import { Download, ShieldAlert } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

interface RetentionCandidate {
  memberId: string;
  memberCode: string;
  displayName: string;
  lastMembershipEndDate: string | null;
  assessmentCount: number;
  hasLegalHold: boolean;
}

export default function RetentionPage() {
  const demo = isDemoMode();
  const { authenticated, apiFetch } = useSession();
  const [items, setItems] = useState<RetentionCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [stepUpTotp, setStepUpTotp] = useState("");

  const [holdMemberId, setHoldMemberId] = useState("");
  const [holdReason, setHoldReason] = useState("");
  const [holdingSubmit, setHoldingSubmit] = useState(false);
  const [exportMemberId, setExportMemberId] = useState("");
  const [exportingSubmit, setExportingSubmit] = useState(false);
  const [exportToken, setExportToken] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (demo || !authenticated) return;
    try {
      const { data } = await apiFetch<{ items: RetentionCandidate[] }>("/api/v1/retention/due");
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Retention review requires Super admin role.");
    }
  }, [apiFetch, authenticated, demo]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: RetentionCandidate[] }>("/api/v1/retention/due")
      .then(({ data }) => {
        if (active) setItems(data.items);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Retention review requires Super admin role.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const toggleSelect = (memberId: string) => {
    setSelectedIds((prev) => (prev.includes(memberId) ? prev.filter((x) => x !== memberId) : [...prev, memberId]));
  };

  const handleConfirmDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!stepUpPassword.trim()) {
      setDialogError("Enter your current Super admin password to authorize retention erasure.");
      return;
    }
    setDialogError(null);
    setError(null);
    const trimmedCode = stepUpTotp.trim();
    const isTotp = /^\d{6}$/.test(trimmedCode);
    try {
      const { data } = await apiFetch<{ wipedAssessmentCount: number }>("/api/v1/retention/confirm-delete", {
        method: "POST",
        body: {
          memberIds: selectedIds,
          currentPassword: stepUpPassword,
          ...(trimmedCode ? (isTotp ? { totpCode: trimmedCode } : { recoveryCode: trimmedCode }) : {}),
        },
      });
      setConfirmOpen(false);
      setStepUpPassword("");
      setStepUpTotp("");
      setSelectedIds([]);
      setToast(`Retention deletion complete: ${data.wipedAssessmentCount} skill review(s) wiped and tombstoned.`);
      await load();
    } catch (err) {
      setDialogError(err instanceof ApiProblemError ? err.message : "Failed to wipe skill reviews.");
    }
  };

  const handleCreateHold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (holdingSubmit) return;
    setHoldError(null);
    if (!holdMemberId.trim()) {
      setHoldError("Select a student from the search list first.");
      return;
    }
    setHoldingSubmit(true);
    try {
      await apiFetch("/api/v1/retention/legal-holds", {
        method: "POST",
        body: { memberId: holdMemberId.trim(), reason: holdReason.trim() },
      });
      setHoldMemberId("");
      setHoldReason("");
      setHoldOpen(false);
      setToast("Legal hold activated.");
      await load();
    } catch (err) {
      setHoldError(err instanceof ApiProblemError ? err.message : "Failed to create legal hold.");
    } finally {
      setHoldingSubmit(false);
    }
  };

  const handlePreparePrivacyExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (exportingSubmit) return;
    setExportError(null);
    setExportToken(null);
    if (!exportMemberId.trim()) {
      setExportError("Select a student from the search list first.");
      return;
    }
    setExportingSubmit(true);
    try {
      const { data } = await apiFetch<{ token: string; expiresAt: string }>(
        `/api/v1/members/${exportMemberId.trim()}/privacy-export`,
        { method: "POST", body: {} },
      );
      setExportToken(data.token);
      setToast(`Privacy export prepared (expires ${data.expiresAt}).`);
    } catch (err) {
      setExportError(err instanceof ApiProblemError ? err.message : "Failed to prepare privacy export.");
    } finally {
      setExportingSubmit(false);
    }
  };

  if (demo) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Health Retention & Privacy"
          subtitle="3-year post-enrolment health record retention review and legal holds"
        />
        <Card>
          <CardTitle>Health Data Retention (Demo)</CardTitle>
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Super admin retention review and tombstones run in server mode.</p>
        </Card>
      </div>
    );
  }

  const eligibleSelected = items.filter((i) => selectedIds.includes(i.memberId) && !i.hasLegalHold);
  const totalSelectedAssessments = eligibleSelected.reduce((sum, i) => sum + i.assessmentCount, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Health Retention & Privacy"
        subtitle="3-year post-enrolment health record retention review and legal holds"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => { setExportError(null); setExportOpen(true); }}>
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Privacy export</span>
            </Button>
            <Button type="button" onClick={() => { setHoldError(null); setHoldOpen(true); }}>
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>Place legal hold</span>
            </Button>
          </div>
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Due for Retention Erasure</CardTitle>
            <p className="text-xs text-[var(--color-text-secondary)]">
              Financial and attendance ledgers are legally retained and never listed here.
            </p>
          </div>
          <Button type="button" variant="danger" disabled={eligibleSelected.length === 0} onClick={() => setConfirmOpen(true)}>
            Confirm erase ({eligibleSelected.length} students)
          </Button>
        </div>

        {loading && items.length === 0 ? (
          <SkeletonRows label="Loading retention list" rows={4} avatar />
        ) : items.length === 0 ? (
          <EmptyState
            title="No students due for erasure"
            description="No students currently due for 3-year health retention erasure."
          />
        ) : (
          <TableRegion label="Retention erasure table">
            <table className="data-table w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Select</th>
                  <th>Student</th>
                  <th>Last Enrolment End</th>
                  <th className="text-right">Skill reviews</th>
                  <th>Hold Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.memberId} className="stack-row">
                    <td data-label="Select" className="py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${c.displayName}`}
                        disabled={c.hasLegalHold}
                        checked={selectedIds.includes(c.memberId)}
                        onChange={() => toggleSelect(c.memberId)}
                        className="h-4 w-4"
                      />
                    </td>
                    <td className="cell-primary py-2.5 font-medium">
                      <span className="flex items-center gap-2.5">
                        <Avatar name={c.displayName} />
                        <span>
                          {c.displayName} ({c.memberCode})
                        </span>
                      </span>
                    </td>
                    <td data-label="Last enrolment end" className="py-2.5 font-mono text-xs tabular-nums">{c.lastMembershipEndDate ?? "—"}</td>
                    <td data-label="Skill reviews" className="tabular-nums py-2.5 sm:text-right">{c.assessmentCount}</td>
                    <td data-label="Status" className="py-2.5">
                      <StatusBadge tone={c.hasLegalHold ? "danger" : "warning"} label={c.hasLegalHold ? "Legal Hold" : "Due"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
        <ListFooter
          shown={items.length}
          total={items.length}
          hasMore={false}
          onMore={() => {}}
          label="Show more"
        />
      </Card>

      {exportToken ? (
        <Notice tone="success">
          Privacy export ready:{" "}
          <a href={`/api/v1/privacy-exports/${exportToken}`} download className="font-semibold underline">
            Download temporary privacy CSV
          </a>
        </Notice>
      ) : null}

      <FormSheet
        open={holdOpen}
        onOpenChange={setHoldOpen}
        title="Place Legal Hold"
        description="Prevents automated or manual retention erasure for this student."
        error={holdError}
      >
        <form onSubmit={handleCreateHold} className="space-y-3">
          <MemberCombobox
            id="lh-mem"
            label="Student (required)"
            required
            value={holdMemberId}
            onChange={(nextId) => setHoldMemberId(nextId)}
            placeholder="Search student by name, code, or phone…"
          />
          <div>
            <label htmlFor="lh-reason" className="mb-1 block text-xs font-medium">
              Reason <RequiredMark />
            </label>
            <input
              id="lh-reason"
              required
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              className="field"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setHoldOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={holdingSubmit}>
              Create legal hold
            </Button>
          </div>
        </form>
      </FormSheet>

      <FormSheet
        open={exportOpen}
        onOpenChange={setExportOpen}
        title="Short-Lived Privacy Export (1h TTL)"
        description="Generates a temporary download link valid for one hour."
        error={exportError}
      >
        <form onSubmit={handlePreparePrivacyExport} className="space-y-3">
          <MemberCombobox
            id="px-mem"
            label="Student (required)"
            required
            value={exportMemberId}
            onChange={(nextId) => setExportMemberId(nextId)}
            placeholder="Search student by name, code, or phone…"
          />
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setExportOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={exportingSubmit}>
              Prepare export link
            </Button>
          </div>
        </form>
        {exportToken ? (
          <Notice tone="success">
            <a href={`/api/v1/privacy-exports/${exportToken}`} download className="font-semibold underline">
              Download temporary privacy CSV
            </a>
          </Notice>
        ) : null}
      </FormSheet>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(nextOpen) => {
          setConfirmOpen(nextOpen);
          if (!nextOpen) {
            setStepUpPassword("");
            setStepUpTotp("");
            setDialogError(null);
          }
        }}
        title="Confirm skill review retention deletion"
        description="This permanently wipes skill review measures and notes and records replay-safe privacy tombstones."
        consequence={`Exact scope: ${eligibleSelected.length} student(s), ${totalSelectedAssessments} skill review record(s).`}
        confirmLabel={`Erase ${totalSelectedAssessments} skill review(s)`}
        onConfirm={() => void handleConfirmDelete()}
      >
        <div className="space-y-2.5">
          <Notice tone="error">{dialogError}</Notice>
          <div>
            <label htmlFor="ret-stepup-pw" className="mb-1 block text-xs font-medium text-[var(--color-text-primary)]">
              Super admin password <RequiredMark />
            </label>
            <input
              id="ret-stepup-pw"
              type="password"
              autoComplete="current-password"
              placeholder="Confirm your current password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="ret-stepup-totp" className="mb-1 block text-xs font-medium text-[var(--color-text-secondary)]">
              Authenticator code (required if MFA is enabled)
            </label>
            <input
              id="ret-stepup-totp"
              maxLength={24}
              placeholder="6-digit TOTP or XXXXX-XXXXX-... recovery code"
              value={stepUpTotp}
              onChange={(e) => setStepUpTotp(e.target.value)}
              className="field font-mono"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
