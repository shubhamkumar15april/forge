"use client";

import React, { Suspense, use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CreditCard } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { EditModeSwitch, useEditMode } from "@/components/ui/edit-mode";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import { GuardiansPanel } from "@/components/members/guardians-panel";
import { AppLoginCard, type AppLogin } from "@/components/members/app-login-card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  PaidInvoiceReceiptCard,
  type GeneratedInvoiceDocument,
  type GeneratedInvoiceLine,
} from "@/components/billing/paid-invoice-receipt-card";
import { MemberStatusBadge } from "@/components/members/member-status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useDemoStore } from "@/demo/demo-store";
import type { DerivedMemberStatus } from "@/demo/types";
import { addDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { can } from "@/lib/access/permissions";
import { EMPTY_PAYMENT_DETAILS, PaymentDetailsFields, paymentDetailsBody } from "@/components/billing/payment-details-fields";
import { AutopayCard } from "@/components/billing/autopay-card";
import { StudentDetailsCard, type StudentDetails } from "@/components/members/student-details-card";
import { branchDay } from "@/lib/branch-day";

interface ServerMemberProfile extends StudentDetails {
  id: string;
  memberCode: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  allowDuplicatePhone?: boolean;
  duplicatePhoneReason?: string | null;
  status: string;
  accessStatus: DerivedMemberStatus;
  outstandingMinor?: number | null;
  unallocatedMinor?: number | null;
  currency: string;
  version: number;
  memberships: { id: string; status: string; startDate: string; endDate: string; planName?: string; versionNo?: number }[];
  trainerHistory: { id: string; trainerId: string; trainerName?: string | null; assignedFrom: string; assignedTo: string | null }[];
  recentAttendance: { id: string; checkedInAt: string; gymDay: string; source: string }[];
  upcomingBookings: { id: string; classId: string; className: string; startsAt: string; status: string }[];
  appLogin?: AppLogin | null;
}

interface ServerPlanOption {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; priceMinor: number; currency: string }[];
}

interface ServerTrainerOption {
  id: string;
  name: string;
  status: string;
}

interface MemberBioMapping {
  id: string;
  deviceSerial: string;
  deviceName: string | null;
  externalUserId: string;
  syncStatus: string;
  accessTo: string | null;
  lastError: string | null;
}

interface MemberBioDevice {
  id: string;
  serialNumber: string;
  deviceName: string;
  revokedAt: string | null;
}

function ServerMemberDetailView({ id }: { id: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const { user, branchId, branchName, branchTimeZone, authenticated, apiFetch } = useSession();
  const [profile, setProfile] = useState<ServerMemberProfile | null>(null);
  const [plans, setPlans] = useState<ServerPlanOption[]>([]);
  const [trainers, setTrainers] = useState<ServerTrainerOption[]>([]);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [freezeResume, setFreezeResume] = useState(() => addDaysIso(new Date().toISOString().slice(0, 10), 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState("");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [bioEnabled, setBioEnabled] = useState(false);
  const [bioDevices, setBioDevices] = useState<MemberBioDevice[]>([]);
  const [bioMappings, setBioMappings] = useState<MemberBioMapping[]>([]);
  const [bioTargetSerial, setBioTargetSerial] = useState("");
  const [consent, setConsent] = useState<{ smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean } | null>(null);
  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editAllowDuplicate, setEditAllowDuplicate] = useState(false);
  const [editDuplicateReason, setEditDuplicateReason] = useState("");
  const editMode = useEditMode(false, () => {
    if (!profile) return;
    setEditFirstName(profile.firstName);
    setEditLastName(profile.lastName);
    setEditPhone(profile.phone ?? "");
    setEditEmail(profile.email ?? "");
    setEditNotes(profile.notes ?? "");
    setEditAllowDuplicate(Boolean(profile.allowDuplicatePhone));
    setEditDuplicateReason(profile.duplicatePhoneReason ?? "");
  });
  const [busyAction, setBusyAction] = useState(false);
  const [payBoxOpen, setPayBoxOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [paidInvoiceDoc, setPaidInvoiceDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const canEdit = can(user, "students.edit");
  const canEnrol = can(user, "students.enrol");
  const canCancel = can(user, "students.cancel_enrolment");
  const canCollect = can(user, "billing.collect");
  const canMessage = can(user, "messages.manage");
  const canBiometrics = can(user, "biometrics.manage");

  const loadProfile = useCallback(async () => {
    try {
      const [{ data: mem }, trRes, plRes] = await Promise.all([
        apiFetch<ServerMemberProfile>(`/api/v1/members/${id}`),
        canEdit
          ? apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers")
          : Promise.resolve({ data: { items: [] as ServerTrainerOption[] } }),
        canEnrol
          ? apiFetch<{ items: ServerPlanOption[] }>("/api/v1/plans").catch(() => ({ data: { items: [] as ServerPlanOption[] } }))
          : Promise.resolve({ data: { items: [] as ServerPlanOption[] } }),
      ]);
      setProfile(mem);
      setTrainers(trRes.data.items);
      setPlans(plRes.data.items);
      const firstActive = plRes.data.items.find((p) => p.active);
      const latestVer = firstActive?.versions.at(-1);
      if (latestVer) {
        setRenewPlanVersionId((prev) => prev || latestVer.id);
      }
      if (canBiometrics) {
        const [{ data: bioState }, { data: bioMaps }] = await Promise.all([
          apiFetch<{ connector: { enabled: boolean } | null; devices: MemberBioDevice[] }>("/api/v1/integrations/biometrics").catch(
            () => ({ data: { connector: null, devices: [] as MemberBioDevice[] } }),
          ),
          apiFetch<{ items: MemberBioMapping[] }>(
            `/api/v1/integrations/biometrics/mappings?memberId=${encodeURIComponent(id)}`,
          ).catch(() => ({ data: { items: [] as MemberBioMapping[] } })),
        ]);
        setBioEnabled(Boolean(bioState.connector?.enabled));
        setBioDevices(bioState.devices.filter((d) => !d.revokedAt));
        setBioMappings(bioMaps.items);
        if (bioState.devices.length > 0) {
          setBioTargetSerial((prev) => prev || bioState.devices.find((d) => !d.revokedAt)?.serialNumber || "");
        }
      }
    } catch (err) {
      setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load student profile.");
    }
  }, [apiFetch, canBiometrics, canEdit, canEnrol, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerMemberProfile>(`/api/v1/members/${id}`)
      .then(({ data }) => {
        if (active) setProfile(data);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Student not found.");
      });
    if (canEdit) {
      void apiFetch<{ items: ServerTrainerOption[] }>("/api/v1/trainers")
        .then(({ data }) => {
          if (active) setTrainers(data.items);
        })
        .catch(() => {});
    }
    if (canEnrol) {
      void apiFetch<{ items: ServerPlanOption[] }>("/api/v1/plans")
        .then(({ data }) => {
          if (!active) return;
          setPlans(data.items);
          const firstActive = data.items.find((p) => p.active);
          const latestVer = firstActive?.versions.at(-1);
          if (latestVer) {
            setRenewPlanVersionId(latestVer.id);
          }
        })
        .catch(() => {});
    }
    if (canMessage) {
      void apiFetch<{ smsOptIn: boolean; whatsappOptIn: boolean; emailOptIn: boolean }>(
        `/api/v1/members/${id}/messaging-consent`,
      )
        .then(({ data }) => {
          if (active) setConsent(data);
        })
        .catch(() => {});
    }
    if (canBiometrics) {
      void Promise.all([
        apiFetch<{ connector: { enabled: boolean } | null; devices: MemberBioDevice[] }>("/api/v1/integrations/biometrics"),
        apiFetch<{ items: MemberBioMapping[] }>(
          `/api/v1/integrations/biometrics/mappings?memberId=${encodeURIComponent(id)}`,
        ),
      ])
        .then(([{ data: bioState }, { data: bioMaps }]) => {
          if (!active) return;
          setBioEnabled(Boolean(bioState.connector?.enabled));
          const activeDevs = bioState.devices.filter((d) => !d.revokedAt);
          setBioDevices(activeDevs);
          setBioMappings(bioMaps.items);
          if (activeDevs.length > 0) {
            setBioTargetSerial((prev) => prev || activeDevs[0]!.serialNumber);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchId, canBiometrics, canEdit, canEnrol, canMessage, id]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Student not found" backHref="/members" backLabel="Students" />
        <Notice tone="error">{loadError}</Notice>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-4">
        <PageHeader title="Student profile" backHref="/members" backLabel="Students" />
        <Card>
          <SkeletonLines label="student profile" lines={5} />
        </Card>
      </div>
    );
  }

  const currentMs =
    profile.memberships.find((m) => m.status === "active" || m.status === "frozen" || m.status === "scheduled") ??
    profile.memberships[0] ??
    null;

  const activeTrainerEntry = profile.trainerHistory.find((a) => !a.assignedTo);
  const currentTrainer = trainers.find((t) => t.id === activeTrainerEntry?.trainerId) ?? null;

  const runAction = async (fn: () => Promise<string>) => {
    if (busyAction) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback(msg);
      await loadProfile();
    } catch (err) {
      setFeedback(err instanceof ApiProblemError ? err.message : "Action failed.");
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${profile.firstName} ${profile.lastName}`}
        subtitle={`${profile.memberCode} · ${profile.phone ?? "No phone"} · ${profile.email ?? "No email"}`}
        backHref="/members"
        backLabel="Students"
        status={<MemberStatusBadge status={profile.accessStatus} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && profile.status !== "anonymized" ? (
              <EditModeSwitch
                label="Edit profile"
                disabled={busyAction}
                mode={{
                  ...editMode,
                  request: (next) => {
                    if (next && !editMode.on) {
                      setEditFirstName(profile.firstName);
                      setEditLastName(profile.lastName);
                      setEditPhone(profile.phone ?? "");
                      setEditEmail(profile.email ?? "");
                      setEditNotes(profile.notes ?? "");
                      setEditAllowDuplicate(Boolean(profile.allowDuplicatePhone));
                      setEditDuplicateReason(profile.duplicatePhoneReason ?? "");
                    }
                    editMode.request(next);
                  },
                }}
              />
            ) : null}
            {canEdit ? (
              <Button asChild variant="secondary">
                <Link href={`/members/${profile.id}/history`}>History</Link>
              </Button>
            ) : null}
            {user?.role === "owner" ? (
              <Button asChild variant="secondary">
                <a href={`/api/v1/members/${profile.id}/export?format=csv`} download>
                  Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        }
      />

      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {paidInvoiceDoc ? (
        <PaidInvoiceReceiptCard doc={paidInvoiceDoc} onDismiss={() => setPaidInvoiceDoc(null)} />
      ) : null}

      {canCollect && (profile.outstandingMinor ?? 0) > 0 && !paidInvoiceDoc ? (
        <Card className="no-print space-y-4 border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[var(--color-accent-text)]">
                {enrolledParam ? "Enrolment Confirmed · Payment Pending" : "Outstanding Balance Due"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--color-text-primary)]">
                Amount payable:{" "}
                <span className="tabular-nums text-[var(--color-accent-text)]">
                  {formatMoneyMinor(profile.outstandingMinor ?? 0, profile.currency)}
                </span>
              </p>
            </div>
            {!payBoxOpen && (profile.outstandingMinor ?? 0) > 0 ? (
              <Button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  setPayMajor(((profile.outstandingMinor ?? 0) / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayBoxOpen(true);
                }}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
          </div>

          {payBoxOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amountMinor = Math.round(Number(payMajor || "0") * 100);
                if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                  setFeedback("Enter a positive payment amount.");
                  return;
                }
                void runAction(async () => {
                  const { data } = await apiFetch<{
                    payment: {
                      id: string;
                      amountMinor: number;
                      netAllocatedMinor: number;
                      unallocatedMinor: number;
                      currency: string;
                      method: string;
                    };
                    allocations: { invoiceId: string }[];
                  }>("/api/v1/payments", {
                    method: "POST",
                    idempotencyKey: crypto.randomUUID(),
                    body: {
                      memberId: profile.id,
                      amountMinor,
                      currency: profile.currency,
                      ...paymentDetailsBody(details),
                    },
                  });

                  const resolvedInvoiceId = invoiceIdParam ?? data.allocations?.[0]?.invoiceId ?? null;
                  type FetchedInvoicePayload = {
                    id: string;
                    number: string;
                    status: string;
                    issueDate: string;
                    dueDate: string;
                    totalMinor: number;
                    allocatedMinor: number;
                    outstandingMinor: number;
                    lines: GeneratedInvoiceLine[];
                  };
                  let invDetail: FetchedInvoicePayload | null = null;
                  if (resolvedInvoiceId) {
                    try {
                      const invRes = await apiFetch<FetchedInvoicePayload>(`/api/v1/invoices/${encodeURIComponent(resolvedInvoiceId)}`);
                      invDetail = invRes.data;
                    } catch {
                      // Fallback to payment summary
                    }
                  }

                  setPaidInvoiceDoc({
                    invoiceId: invDetail?.id ?? resolvedInvoiceId,
                    invoiceNumber: invDetail?.number ?? null,
                    invoiceStatus: invDetail?.status ?? "paid",
                    issueDate: invDetail?.issueDate ?? null,
                    dueDate: invDetail?.dueDate ?? null,
                    totalMinor: invDetail?.totalMinor ?? data.payment.amountMinor,
                    allocatedMinor: invDetail?.allocatedMinor ?? data.payment.netAllocatedMinor,
                    outstandingMinor: invDetail?.outstandingMinor ?? 0,
                    lines: invDetail?.lines,
                    receiptNumber: `RCPT-${data.payment.id.slice(-6).toUpperCase()}`,
                    paymentId: data.payment.id,
                    branchName: branchName || "Forge Branch",
                    memberName: `${profile.firstName} ${profile.lastName}`.trim(),
                    memberCode: profile.memberCode,
                    amountPaidMinor: data.payment.amountMinor,
                    netAllocatedMinor: data.payment.netAllocatedMinor,
                    unallocatedMinor: data.payment.unallocatedMinor,
                    currency: data.payment.currency,
                    method: data.payment.method,
                    reference: details.externalReference.trim() || null,
                    issuedAt: new Date().toISOString(),
                  });
                  setPayBoxOpen(false);
                  setDetails(EMPTY_PAYMENT_DETAILS);
                  return "Payment completed and paid invoice generated below.";
                });
              }}
              className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 sm:grid-cols-4"
            >
              <div>
                <label htmlFor="prof-pay-amt" className="mb-1 block text-xs font-medium">
                  Amount ({profile.currency})
                </label>
                <MoneyInput
                  id="prof-pay-amt"
                  required
                  symbol={profile.currency === "INR" ? "₹" : ""}
                  value={payMajor}
                  onValueChange={setPayMajor}
                  className="field-sm"
                />
              </div>
              <PaymentDetailsFields idPrefix="prof-pay" value={details} onChange={setDetails} noteClassName="sm:col-span-3" />
              <div className="flex items-end gap-2">
                <Button type="submit" disabled={busyAction} className="flex-1">
                  {busyAction ? "Paying..." : "Confirm & generate invoice"}
                </Button>
                <Button type="button" variant="secondary" disabled={busyAction} onClick={() => setPayBoxOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </Card>
      ) : null}

      {editMode.on && canEdit && profile.status !== "anonymized" ? (
        <Card>
          <CardTitle className="mb-3">Edit Student Profile</CardTitle>
          <form
            onChange={editMode.markDirty}
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(async () => {
                await apiFetch(`/api/v1/members/${profile.id}`, {
                  method: "PATCH",
                  ifMatch: profile.version,
                  body: {
                    firstName: editFirstName.trim(),
                    lastName: editLastName.trim(),
                    phone: editPhone.trim() || null,
                    email: editEmail.trim() || null,
                    notes: editNotes.trim() || null,
                    ...(user?.role === "owner"
                      ? {
                          allowDuplicatePhone: editAllowDuplicate,
                          duplicatePhoneReason: editAllowDuplicate ? editDuplicateReason.trim() : null,
                        }
                      : {}),
                  },
                });
                editMode.finish();
                return "Student profile updated.";
              });
            }}
            className="space-y-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-first-name" className="mb-1 block text-xs font-medium">
                  First name (required)
                </label>
                <input
                  id="edit-first-name"
                  required
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-last-name" className="mb-1 block text-xs font-medium">
                  Last name (required)
                </label>
                <input
                  id="edit-last-name"
                  required
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-phone" className="mb-1 block text-xs font-medium">
                  Phone
                </label>
                <input
                  id="edit-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="+919000000099"
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="edit-email" className="mb-1 block text-xs font-medium">
                  Email
                </label>
                <input
                  id="edit-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="student@example.com"
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                />
              </div>
            </div>
            <div>
              <label htmlFor="edit-notes" className="mb-1 block text-xs font-medium">
                Notes
              </label>
              <textarea
                id="edit-notes"
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5 text-sm text-[var(--color-text-primary)]"
              />
            </div>
            {user?.role === "owner" ? (
              <div className="space-y-2 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={editAllowDuplicate}
                    onChange={(e) => setEditAllowDuplicate(e.target.checked)}
                  />
                  <span>Super admin override: allow duplicate branch phone number</span>
                </label>
                {editAllowDuplicate ? (
                  <input
                    aria-label="Duplicate phone override reason"
                    required
                    placeholder="Required reason..."
                    value={editDuplicateReason}
                    onChange={(e) => setEditDuplicateReason(e.target.value)}
                    className="min-h-10 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2.5 text-sm"
                  />
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busyAction}>
                {busyAction ? "Saving..." : "Save changes"}
              </Button>
              <Button type="button" variant="secondary" disabled={busyAction} onClick={() => editMode.request(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {profile.status !== "anonymized" ? (
        <StudentDetailsCard studentId={profile.id} version={profile.version} details={profile} currency={profile.currency}
          today={branchDay(branchTimeZone)} canEdit={canEdit} showDiscount={can(user, "billing.view")} onSaved={loadProfile} />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Enrolment</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {currentMs.planName ? `${currentMs.planName} · ` : ""}{currentMs.startDate} to {currentMs.endDate} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {canEnrol || canCancel ? (
            currentMs ? (
              <div className="flex flex-wrap gap-2">
                {canEnrol && currentMs.status === "active" ? (
                  <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                    Freeze enrolment
                  </Button>
                ) : null}
                {canEnrol && currentMs.status === "frozen" ? (
                  <Button
                    type="button"
                    onClick={() =>
                      void runAction(async () => {
                        await apiFetch(`/api/v1/memberships/${currentMs.id}/resume`, {
                          method: "POST",
                          body: { reason: "Staff resume" },
                        });
                        return "Enrolment resumed.";
                      })
                    }
                  >
                    Resume now
                  </Button>
                ) : null}
                {canCancel && currentMs.status !== "cancelled" && currentMs.status !== "expired" ? (
                  <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                    Cancel enrolment
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-[var(--color-text-secondary)]">No enrolment on record.</p>
                <Button asChild>
                  <Link href={`/enroll?memberId=${profile.id}`}>Enrol in plan</Link>
                </Button>
              </div>
            )
          ) : null}

          {freezeOpen && currentMs ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAction(async () => {
                  await apiFetch(`/api/v1/memberships/${currentMs.id}/freeze`, {
                    method: "POST",
                    body: { startDate: freezeStart, plannedResumeDate: freezeResume, reason: freezeReason },
                  });
                  setFreezeOpen(false);
                  return "Enrolment frozen.";
                });
              }}
              className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {plans.filter((p) => p.active && p.versions.length > 0).length === 0 ? (
                    <option value="">No active plans</option>
                  ) : null}
                  {plans
                    .filter((p) => p.active && p.versions.length > 0)
                    .map((p) => {
                      const v = p.versions.at(-1);
                      if (!v) return null;
                      return (
                        <option key={v.id} value={v.id}>
                          {p.name} ({formatMoneyMinor(v.priceMinor, v.currency)})
                        </option>
                      );
                    })}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId || busyAction}
                  onClick={() =>
                    void runAction(async () => {
                      const { data } = await apiFetch<{ invoice: { number: string } }>(
                        `/api/v1/memberships/${currentMs.id}/renew`,
                        {
                          method: "POST",
                          idempotencyKey: crypto.randomUUID(),
                          body: { planVersionId: renewPlanVersionId, startDate: null },
                        },
                      );
                      return `Renewed! Created invoice ${data.invoice.number} (status: open).`;
                    })
                  }
                >
                  Renew enrolment
                </Button>
              </div>
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          {user?.role !== "trainer" && typeof profile.outstandingMinor === "number" ? (
          <Card>
            <CardTitle>Balances</CardTitle>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(profile.outstandingMinor ?? 0, profile.currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                  {formatMoneyMinor(profile.unallocatedMinor ?? 0, profile.currency)}
                </dd>
              </div>
            </dl>
          </Card>
          ) : null}

          {can(user, "billing.view") ? <AutopayCard member={{ id: profile.id, name: `${profile.firstName} ${profile.lastName}`.trim(), phone: profile.phone }} /> : null}

          <Card>
            <CardTitle>Instructor assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            {canEdit ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <select
                  aria-label="Assign instructor"
                  value={selectedTrainerId}
                  onChange={(e) => setSelectedTrainerId(e.target.value)}
                  className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
                >
                  <option value="">Select instructor...</option>
                  {trainers
                    .filter((t) => t.status === "active")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!selectedTrainerId || busyAction}
                  onClick={() => {
                    if (!selectedTrainerId) return;
                    void runAction(async () => {
                      await apiFetch(`/api/v1/members/${profile.id}/trainer`, {
                        method: "POST",
                        body: { trainerId: selectedTrainerId },
                      });
                      return "Instructor assigned.";
                    });
                  }}
                >
                  Assign
                </Button>
              </div>
            ) : null}
            {profile.trainerHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {profile.trainerHistory.map((a) => {
                  const t = trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerName ?? a.trainerId}: {a.assignedFrom} – {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
          {user?.role === "owner" && profile.status !== "anonymized" ? (
            <Card className="flex flex-wrap items-center justify-between gap-3 border-[var(--color-danger)]/35">
              <div>
                <CardTitle className="text-sm text-[var(--color-danger-text)]">Danger zone</CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Removes personal details for this student while keeping financial records intact.
                </p>
              </div>
              <Button type="button" variant="danger" size="sm" disabled={busyAction} onClick={() => setDeleteOpen(true)}>
                Delete student
              </Button>
            </Card>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {profile.recentAttendance.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.recentAttendance.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{a.gymDay}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {profile.upcomingBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {profile.upcomingBookings.map((b) => (
                <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <Link href={`/classes/${b.classId}`} className="text-[var(--color-accent-text)] hover:underline">
                    {b.className}
                  </Link>
                  <span className="text-xs">{b.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <AppLoginCard memberId={id} login={profile.appLogin} canCreate={canEdit && profile.status !== "anonymized"} onCreated={loadProfile} />

      <GuardiansPanel memberId={id} canEdit={canEdit} />

      {canMessage && consent ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Notification Consent (SMS / WhatsApp / Email)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Reminder jobs respect per-channel opt-in consent before dispatching.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                void runAction(async () => {
                  await apiFetch(`/api/v1/members/${profile.id}/messaging-consent`, {
                    method: "PUT",
                    body: { ...consent, source: "member_profile" },
                  });
                  return "Updated notification opt-in preferences.";
                })
              }
            >
              Save preferences
            </Button>
          </div>
          <div className="flex flex-wrap gap-5 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.smsOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, smsOptIn: e.target.checked } : c))}
              />
              <span>SMS Opt-In</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.whatsappOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, whatsappOptIn: e.target.checked } : c))}
              />
              <span>WhatsApp Opt-In</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={consent.emailOptIn}
                onChange={(e) => setConsent((c) => (c ? { ...c, emailOptIn: e.target.checked } : c))}
              />
              <span>Email Opt-In</span>
            </label>
          </div>
        </Card>
      ) : null}

      {canBiometrics && bioEnabled ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Biometric Access Terminals (TimeWatch iDMS)</CardTitle>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Manage hardware access sync for {profile.memberCode}. Validity windows follow active enrolment dates.
              </p>
            </div>
            <Link href="/settings/integrations" className="text-xs font-medium text-[var(--color-accent-text)] hover:underline">
              Integration settings
            </Link>
          </div>

          {bioMappings.length > 0 ? (
            <ul className="space-y-2 text-xs">
              {bioMappings.map((mp) => (
                <li
                  key={mp.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--color-text-primary)]">
                        {mp.deviceName ?? mp.deviceSerial}
                      </span>
                      <StatusBadge
                        tone={mp.syncStatus === "synced" ? "active" : mp.syncStatus === "failed" ? "danger" : "warning"}
                        label={mp.syncStatus}
                      />
                    </div>
                    <p className="mt-0.5 text-[var(--color-text-secondary)]">
                      UserID: <span className="font-mono">{mp.externalUserId}</span>
                      {mp.accessTo ? ` · Valid thru ${mp.accessTo.slice(0, 10)}` : " · Suspended"}
                      {mp.lastError ? ` · ${mp.lastError}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void runAction(async () => {
                          await apiFetch(`/api/v1/integrations/biometrics/mappings/${mp.id}/resync`, { method: "POST" });
                          return `Re-synced ${mp.deviceSerial}.`;
                        })
                      }
                    >
                      Re-sync
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        void runAction(async () => {
                          await apiFetch(`/api/v1/integrations/biometrics/mappings/${mp.id}`, { method: "DELETE" });
                          return `Removed from ${mp.deviceSerial}.`;
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--color-text-secondary)]">Not enrolled on any biometric terminal yet.</p>
          )}

          {bioDevices.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="min-w-52 flex-1">
                <label htmlFor="mem-bio-serial" className="mb-1 block text-xs font-medium">
                  Enrol on terminal
                </label>
                <select
                  id="mem-bio-serial"
                  value={bioTargetSerial}
                  onChange={(e) => setBioTargetSerial(e.target.value)}
                  className="min-h-10 w-full rounded border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 text-xs"
                >
                  {bioDevices.map((d) => (
                    <option key={d.id} value={d.serialNumber}>
                      {d.deviceName} ({d.serialNumber})
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void runAction(async () => {
                    await apiFetch("/api/v1/integrations/biometrics/mappings", {
                      method: "POST",
                      body: { memberId: profile.id, serial: bioTargetSerial, externalUserId: profile.memberCode },
                    });
                    return `Synced biometric access to ${bioTargetSerial}.`;
                  })
                }
              >
                Enrol / Sync
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel enrolment"
          description={`Cancel ${profile.firstName} ${profile.lastName}'s enrolment immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel enrolment"
          onConfirm={async () => {
            await runAction(async () => {
              await apiFetch(`/api/v1/memberships/${currentMs.id}/cancel`, {
                method: "POST",
                body: { effectiveDate: null, reason: "Staff cancelled immediately" },
              });
              setCancelConfirmOpen(false);
              return "Enrolment cancelled (no automatic refund).";
            });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete student"
        description={`Delete ${profile.firstName} ${profile.lastName} (${profile.memberCode})?`}
        consequence="Their details, photo, documents and app login are removed and unpaid invoices are cancelled. Payments already received stay in the accounts. This can't be undone."
        confirmLabel="Delete student"
        onConfirm={async () => {
          setFeedback(null);
          try {
            await apiFetch(`/api/v1/members/${profile.id}`, { method: "DELETE", ifMatch: profile.version });
            router.push("/members");
          } catch (err) {
            setFeedback(err instanceof ApiProblemError ? err.message : "The student could not be deleted.");
            await loadProfile();
          }
          setDeleteOpen(false);
        }}
      />
    </div>
  );
}

function DemoMemberDetailView({ id }: { id: string }) {
  const searchParams = useSearchParams();
  const enrolledParam = searchParams.get("enrolled") === "1";
  const invoiceIdParam = searchParams.get("invoiceId");
  const {
    state,
    getDerivedMemberStatus,
    getMemberActiveMembership,
    getMemberOutstandingMinor,
    getMemberUnallocatedMinor,
    getInvoiceOutstandingMinor,
    getCurrentTrainerForMember,
    freezeMembership,
    resumeMembership,
    cancelMembership,
    renewMembership,
    assignTrainer,
    recordPayment,
    deleteMember,
  } = useDemoStore();
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const member = state.members.find((m) => m.id === id);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeStart, setFreezeStart] = useState(state.todayGymDay);
  const [freezeResume, setFreezeResume] = useState(addDaysIso(state.todayGymDay, 7));
  const [freezeReason, setFreezeReason] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [renewPlanVersionId, setRenewPlanVersionId] = useState(state.plans[0]?.currentVersionId ?? "");
  const [selectedTrainerId, setSelectedTrainerId] = useState("");
  const [payBoxOpen, setPayBoxOpen] = useState(false);
  const [payMajor, setPayMajor] = useState("0");
  const [details, setDetails] = useState(EMPTY_PAYMENT_DETAILS);
  const [paidInvoiceDoc, setPaidInvoiceDoc] = useState<GeneratedInvoiceDocument | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!member) {
    return (
      <div className="space-y-4">
        <PageHeader title="Student not found" backHref="/members" backLabel="Students" />
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">No student record exists for ID {id}.</p>
        </Card>
      </div>
    );
  }

  const derivedStatus = getDerivedMemberStatus(member.id);
  const currentMs = getMemberActiveMembership(member.id);
  const outstanding = getMemberOutstandingMinor(member.id);
  const unallocated = getMemberUnallocatedMinor(member.id);
  const currentTrainer = getCurrentTrainerForMember(member.id);
  const memberCheckIns = state.attendance.filter((a) => a.memberId === member.id).slice(0, 10);
  const memberBookings = state.bookings.filter((b) => b.memberId === member.id && b.status !== "cancelled");
  const assignmentHistory = state.trainerAssignments.filter((a) => a.memberId === member.id);

  const handleFreeze = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMs) return;
    const res = freezeMembership({
      membershipId: currentMs.id,
      startDate: freezeStart,
      plannedResumeDate: freezeResume,
      reason: freezeReason,
    });
    setFeedback(res.ok ? "Enrolment frozen." : res.error ?? "Freeze rejected.");
    if (res.ok) setFreezeOpen(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${member.firstName} ${member.lastName}`}
        subtitle={`${member.memberCode} · ${member.phone ?? "No phone"} · ${member.email ?? "No email"}`}
        backHref="/members"
        backLabel="Students"
        status={<MemberStatusBadge status={derivedStatus} />}
        actions={
          <Button asChild variant="secondary">
            <Link href={`/members/${member.id}/history`}>History</Link>
          </Button>
        }
      />

      <Toast onClose={() => setFeedback(null)}>{feedback}</Toast>

      {paidInvoiceDoc ? (
        <PaidInvoiceReceiptCard doc={paidInvoiceDoc} onDismiss={() => setPaidInvoiceDoc(null)} />
      ) : null}

      {(enrolledParam || outstanding > 0) && !paidInvoiceDoc ? (
        <Card className="no-print space-y-4 border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)]/25">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[var(--color-accent-text)]">
                {enrolledParam ? "Enrolment Confirmed · Payment Pending" : "Outstanding Balance Due"}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[var(--color-text-primary)]">
                Amount payable:{" "}
                <span className="tabular-nums text-[var(--color-accent-text)]">
                  {formatMoneyMinor(outstanding, state.branch.currency)}
                </span>
              </p>
            </div>
            {!payBoxOpen && outstanding > 0 ? (
              <Button
                type="button"
                onClick={() => {
                  setPayMajor((outstanding / 100).toFixed(2).replace(/\.00$/, ""));
                  setPayBoxOpen(true);
                }}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>Pay now</span>
              </Button>
            ) : null}
          </div>

          {payBoxOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const amountMinor = Math.round(Number(payMajor || "0") * 100);
                if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
                  setFeedback("Enter a positive payment amount.");
                  return;
                }
                const res = recordPayment({
                  memberId: member.id,
                  amountMinor,
                  ...paymentDetailsBody(details),
                });
                if (!res.ok || !res.data) {
                  setFeedback(res.error ?? "Payment failed.");
                  return;
                }
                const targetInv =
                  (invoiceIdParam ? state.invoices.find((inv) => inv.id === invoiceIdParam) : null) ??
                  state.invoices.find((inv) => inv.memberId === member.id && inv.status !== "void");
                const invTotal = targetInv?.totalMinor ?? amountMinor;
                const invRemaining = targetInv
                  ? Math.max(0, getInvoiceOutstandingMinor(targetInv.id) - amountMinor)
                  : 0;
                setPaidInvoiceDoc({
                  invoiceId: targetInv?.id ?? null,
                  invoiceNumber: targetInv?.number ?? null,
                  invoiceStatus: invRemaining === 0 ? "paid" : "partially_paid",
                  issueDate: targetInv?.issueDate ?? state.todayGymDay,
                  dueDate: targetInv?.dueDate ?? state.todayGymDay,
                  totalMinor: invTotal,
                  allocatedMinor: invTotal - invRemaining,
                  outstandingMinor: invRemaining,
                  lines: targetInv?.lines.map((l) => ({
                    id: l.id,
                    description: l.description,
                    quantity: l.quantity,
                    amountMinor: l.amountMinor,
                  })),
                  receiptNumber: `RCPT-${res.data.id.slice(-6).toUpperCase()}`,
                  paymentId: res.data.id,
                  branchName: state.branch.name,
                  memberName: `${member.firstName} ${member.lastName}`.trim(),
                  memberCode: member.memberCode,
                  amountPaidMinor: res.data.amountMinor,
                  netAllocatedMinor: Math.min(res.data.amountMinor, invTotal),
                  unallocatedMinor: Math.max(0, res.data.amountMinor - invTotal),
                  currency: res.data.currency,
                  method: res.data.method,
                  reference: res.data.externalReference,
                  issuedAt: res.data.receivedAt,
                });
                setPayBoxOpen(false);
                setDetails(EMPTY_PAYMENT_DETAILS);
                setFeedback("Payment completed and paid invoice generated below.");
              }}
              className="grid gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 sm:grid-cols-4"
            >
              <div>
                <label htmlFor="demo-prof-pay-amt" className="mb-1 block text-xs font-medium">
                  Amount ({state.branch.currency})
                </label>
                <MoneyInput
                  id="demo-prof-pay-amt"
                  required
                  symbol={state.branch.currency === "INR" ? "₹" : ""}
                  value={payMajor}
                  onValueChange={setPayMajor}
                  className="field-sm"
                />
              </div>
              <PaymentDetailsFields idPrefix="demo-prof-pay" value={details} onChange={setDetails} noteClassName="sm:col-span-3" />
              <div className="flex items-end gap-2">
                <Button type="submit" className="flex-1">
                  Confirm &amp; generate invoice
                </Button>
                <Button type="button" variant="secondary" onClick={() => setPayBoxOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
        </Card>
      ) : null}

      {member.status !== "anonymized" ? (
        <StudentDetailsCard studentId={member.id} version={1} details={{ ...member, discountLeft: member.discountTimes }} currency={state.branch.currency}
          today={state.todayGymDay} canEdit={false} showDiscount onSaved={() => undefined} />
      ) : null}
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete student"
        description={`Delete ${member.firstName} ${member.lastName} (${member.memberCode})?`}
        consequence="Their personal details are removed. Payments already received stay in the accounts."
        confirmLabel="Delete student"
        onConfirm={() => {
          deleteMember(member.id);
          router.push("/members");
        }}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <CardTitle>Enrolment</CardTitle>
            {currentMs ? (
              <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">
                {currentMs.startDate} to {currentMs.endDate} ({currentMs.status})
              </span>
            ) : null}
          </div>

          {currentMs ? (
            <div className="flex flex-wrap gap-2">
              {currentMs.status === "active" ? (
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen((v) => !v)}>
                  Freeze enrolment
                </Button>
              ) : null}
              {currentMs.status === "frozen" ? (
                <Button
                  type="button"
                  onClick={() => {
                    const res = resumeMembership(currentMs.id);
                    setFeedback(res.ok ? "Enrolment resumed." : res.error ?? "Resume failed.");
                  }}
                >
                  Resume now
                </Button>
              ) : null}
              {(state.activeRole === "owner" || state.activeRole === "manager") && currentMs.status !== "cancelled" && currentMs.status !== "expired" ? (
                <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
                  Cancel enrolment
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-[var(--color-text-secondary)]">No enrolment on record.</p>
              <Button asChild>
                <Link href={`/enroll?memberId=${member.id}`}>Enrol in plan</Link>
              </Button>
            </div>
          )}

          {freezeOpen && currentMs ? (
            <form onSubmit={handleFreeze} className="space-y-3 rounded-md bg-[var(--color-bg-subtle)] p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="frz-start" className="mb-1 block text-xs font-medium">
                    Start date
                  </label>
                  <input
                    id="frz-start"
                    type="date"
                    required
                    value={freezeStart}
                    onChange={(e) => setFreezeStart(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="frz-resume" className="mb-1 block text-xs font-medium">
                    Planned resume date
                  </label>
                  <input
                    id="frz-resume"
                    type="date"
                    required
                    min={freezeStart}
                    value={freezeResume}
                    onChange={(e) => setFreezeResume(e.target.value)}
                    className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="frz-reason" className="mb-1 block text-xs font-medium">
                  Reason (required)
                </label>
                <input
                  id="frz-reason"
                  required
                  value={freezeReason}
                  onChange={(e) => setFreezeReason(e.target.value)}
                  className="min-h-11 w-full rounded border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-2 text-sm text-[var(--color-text-primary)]"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Confirm freeze</Button>
                <Button type="button" variant="secondary" onClick={() => setFreezeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          {currentMs && (currentMs.status === "active" || currentMs.status === "expired") ? (
            <div className="border-t border-[var(--color-border)] pt-3">
              <p className="mb-2 text-xs font-semibold text-[var(--color-text-secondary)]">Quick renew</p>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Renewal plan"
                  value={renewPlanVersionId}
                  onChange={(e) => setRenewPlanVersionId(e.target.value)}
                  className="min-h-11 min-w-0 max-w-full flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
                >
                  {state.plans.filter((p) => p.active).length === 0 ? (
                    <option value="">No active plans</option>
                  ) : null}
                  {state.plans
                    .filter((p) => p.active)
                    .map((p) => {
                      const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                      return (
                        <option key={p.id} value={p.currentVersionId}>
                          {p.name} ({v ? formatMoneyMinor(v.priceMinor, v.currency) : ""})
                        </option>
                      );
                    })}
                </select>
                <Button
                  type="button"
                  disabled={!renewPlanVersionId}
                  onClick={() => {
                    const res = renewMembership({
                      membershipId: currentMs.id,
                      planVersionId: renewPlanVersionId,
                    });
                    setFeedback(
                      res.ok && res.data
                        ? `Renewed! Created invoice ${res.data.invoice.number} (status: open).`
                        : res.error ?? "Renewal blocked.",
                    );
                  }}
                >
                  Renew enrolment
                </Button>
              </div>
            </div>
          ) : null}
        </Card>

        <div className="space-y-4">
          <GuardiansPanel memberId={id} canEdit={state.activeRole === "owner" || state.activeRole === "manager" || state.activeRole === "reception"} />
          <Card>
            <CardTitle>Balances</CardTitle>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Outstanding</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-danger-text)]">
                  {formatMoneyMinor(outstanding, state.branch.currency)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--color-text-secondary)]">Unallocated credit</dt>
                <dd className="tabular-nums font-semibold text-[var(--color-success-text)]">
                  {formatMoneyMinor(unallocated, state.branch.currency)}
                </dd>
              </div>
            </dl>
          </Card>

          <AutopayCard member={{ id: member.id, name: `${member.firstName} ${member.lastName}`, phone: member.phone }} />

          <Card>
            <CardTitle>Instructor assignment</CardTitle>
            <p className="mt-1 text-sm">
              Current: <strong>{currentTrainer?.name ?? "Unassigned"}</strong>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Assign instructor"
                value={selectedTrainerId}
                onChange={(e) => setSelectedTrainerId(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2 text-sm text-[var(--color-text-primary)]"
              >
                <option value="">Select instructor...</option>
                {state.trainers
                  .filter((t) => t.status === "active")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
              <Button
                type="button"
                variant="secondary"
                disabled={!selectedTrainerId}
                onClick={() => {
                  if (!selectedTrainerId) return;
                  const res = assignTrainer(member.id, selectedTrainerId);
                  setFeedback(res.ok ? "Instructor assigned." : res.error ?? "Assignment failed.");
                }}
              >
                Assign
              </Button>
            </div>
            {assignmentHistory.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs text-[var(--color-text-secondary)]">
                {assignmentHistory.map((a) => {
                  const t = state.trainers.find((tr) => tr.id === a.trainerId);
                  return (
                    <li key={a.id}>
                      {t?.name ?? a.trainerId}: {a.assignedFrom} – {a.assignedTo ?? "Present"}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>
          {state.activeRole === "owner" && member.status !== "anonymized" ? (
            <Card className="flex flex-wrap items-center justify-between gap-3 border-[var(--color-danger)]/35">
              <div>
                <CardTitle className="text-sm text-[var(--color-danger-text)]">Danger zone</CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Removes personal details for this student while keeping financial records intact.
                </p>
              </div>
              <Button type="button" variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                Delete student
              </Button>
            </Card>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Last 10 check-ins</CardTitle>
          {memberCheckIns.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No check-ins recorded.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberCheckIns.map((a) => (
                <li key={a.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                  <span className="tabular-nums">{a.gymDay}</span>
                  <span className="text-xs text-[var(--color-text-secondary)]">{a.source}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Upcoming class bookings</CardTitle>
          {memberBookings.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No active bookings.</p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-sm">
              {memberBookings.map((b) => {
                const cls = state.classes.find((c) => c.id === b.classId);
                return (
                  <li key={b.id} className="flex justify-between border-b border-[var(--color-border)] pb-1.5">
                    <Link href={`/classes/${b.classId}`} className="text-[var(--color-accent)] hover:underline">
                      {cls?.name ?? b.classId}
                    </Link>
                    <span className="text-xs">{b.status}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {currentMs ? (
        <ConfirmDialog
          open={cancelConfirmOpen}
          onOpenChange={setCancelConfirmOpen}
          title="Cancel enrolment"
          description={`Cancel ${member.firstName} ${member.lastName}'s enrolment immediately?`}
          consequence="Status becomes cancelled immediately. No automatic refund is issued."
          confirmLabel="Cancel enrolment"
          onConfirm={() => {
            cancelMembership(currentMs.id);
            setCancelConfirmOpen(false);
            setFeedback("Enrolment cancelled (no automatic refund).");
          }}
        />
      ) : null}
    </div>
  );
}

export default function MemberDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading student profile...</p>}>
      {isDemoMode() ? <DemoMemberDetailView id={id} /> : <ServerMemberDetailView id={id} />}
    </Suspense>
  );
}
