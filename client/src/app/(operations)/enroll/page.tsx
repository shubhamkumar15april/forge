"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { useDemoStore } from "@/demo/demo-store";
import { addDaysIso, formatMoneyMinor } from "@/lib/format";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { branchDay } from "@/lib/branch-day";
import { MemberCombobox } from "@/components/members/member-combobox";
import { can } from "@/lib/access/permissions";
import { MemberAddWorkspace } from "@/components/members/member-add-workspace";

interface ServerPlan {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; durationDays: number; priceMinor: number; currency: string }[];
}

interface ServerTrainerOpt {
  id: string;
  name: string;
  status: string;
}

function ServerEnrollContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMemberId = searchParams.get("memberId") ?? "";
  const { user, authenticated, branchTimeZone, apiFetch } = useSession();

  const [plans, setPlans] = useState<ServerPlan[]>([]);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trainers, setTrainers] = useState<ServerTrainerOpt[]>([]);
  const [memberId, setMemberId] = useState(initialMemberId);
  const [planVersionId, setPlanVersionId] = useState("");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [trainerId, setTrainerId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<{ items: ServerPlan[] }>("/api/v1/plans"),
      apiFetch<{ items: ServerTrainerOpt[] }>("/api/v1/trainers"),
    ])
      .then(([pl, tr]) => {
        if (!active) return;
        const activePlans = pl.data.items.filter((p) => p.active && p.versions.length > 0);
        setPlans(activePlans);
        setTrainers(tr.data.items.filter((t) => t.status === "active"));
        setStartDate(branchDay(branchTimeZone));
        if (activePlans[0]) {
          const latest = activePlans[0].versions.at(-1);
          if (latest) setPlanVersionId(latest.id);
        }
        setLoadError(null);
        setPlansLoaded(true);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load enrolment options.");
          setPlansLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, branchTimeZone]);

  const selectedVersion = plans.flatMap((p) => p.versions).find((v) => v.id === planVersionId);
  const previewEndDate = selectedVersion ? addDaysIso(startDate, selectedVersion.durationDays - 1) : "—";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!memberId) {
      setError("Select an existing student from the search list first.");
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await apiFetch<{ member: { id: string }; invoice?: { id: string } }>("/api/v1/enrollments", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { memberId, member: null, planVersionId, startDate, trainerId: trainerId || null },
      });
      router.push(
        data.invoice?.id
          ? `/members/${data.member.id}?enrolled=1&invoiceId=${encodeURIComponent(data.invoice.id)}`
          : `/members/${data.member.id}?enrolled=1`,
      );
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Enrolment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Enrol student" subtitle="Start a new membership for a student you already have" backHref="/members" backLabel="Students" />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-5">
          {loadError ? (
            <Notice tone="error" className="text-xs font-medium">{loadError}</Notice>
          ) : plansLoaded && plans.length === 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3.5 text-xs"
            >
              <div>
                <p className="font-semibold text-[var(--color-warning-text)]">No active fee plans found</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  Create a fee plan first, then enrol the student.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {can(user, "plans.manage") ? (
                  <Link
                    href="/plans"
                    className="inline-flex min-h-9 items-center rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)]"
                  >
                    Create plan
                  </Link>
                ) : (
                  <span className="text-xs font-medium text-[var(--color-warning-text)]">
                    Ask a Super admin to create a plan
                  </span>
                )}
              </div>
            </div>
          ) : null}
          <MemberCombobox
            id="existing-member"
            label="Select student (required)"
            required
            value={memberId}
            onChange={(nextId) => setMemberId(nextId)}
            placeholder="Search existing student by name, code, or phone…"
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="enr-plan" className="mb-1 block text-sm font-medium">
                Active plan (required)
              </label>
              <select
                id="enr-plan"
                required
                value={planVersionId}
                onChange={(e) => setPlanVersionId(e.target.value)}
                className="field w-full"
              >
                {plans.length === 0 ? (
                  <option value="">
                    {plansLoaded ? "No active plans — create one in Plans first" : "Loading active plans..."}
                  </option>
                ) : (
                  plans.map((p) => {
                    const v = p.versions.at(-1);
                    if (!v) return null;
                    return (
                      <option key={v.id} value={v.id}>
                        {p.name} — {formatMoneyMinor(v.priceMinor, v.currency)}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
            <div>
              <label htmlFor="enr-start" className="mb-1 block text-sm font-medium">
                Start date (required)
              </label>
              <input
                id="enr-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="field w-full"
              />
            </div>
          </div>

          <div>
            <label htmlFor="enr-trainer" className="mb-1 block text-sm font-medium">
              Assign instructor (optional)
            </label>
            <select
              id="enr-trainer"
              value={trainerId}
              onChange={(e) => setTrainerId(e.target.value)}
              className="field w-full"
            >
              <option value="">No instructor</option>
              {trainers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <Notice tone="error" className="p-2.5 text-xs font-medium">{error}</Notice>

          <Button type="submit" disabled={submitting || !planVersionId} className="w-full">
            {submitting ? "Enrolling..." : "Confirm enrolment & create invoice"}
          </Button>
        </form>
      </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-3">
          <CardTitle className="text-sm">Live Enrolment Summary</CardTitle>
          <dl className="space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Inclusive end date</dt>
              <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">{previewEndDate}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Open invoice total</dt>
              <dd className="font-semibold text-[var(--color-accent-text)] tabular-nums">
                {selectedVersion ? formatMoneyMinor(selectedVersion.priceMinor, selectedVersion.currency) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--color-text-secondary)]">Billing mode</dt>
              <dd className="text-[var(--color-text-primary)]">Instant open invoice</dd>
            </div>
          </dl>
        </Card>

        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Front-Desk Checklist</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>For a new student, use Add student.</li>
            <li>Enrolment activation, instructor assignment, and invoice creation commit in one transaction.</li>
            <li>Record payment right after enrolment from the student profile or Billing tab.</li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}

function DemoEnrollContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMemberId = searchParams.get("memberId") ?? "";

  const { state, enrollMember } = useDemoStore();
  const activePlans = state.plans.filter((p) => p.active);

  const [memberId, setMemberId] = useState(initialMemberId);
  const [planVersionId, setPlanVersionId] = useState(activePlans[0]?.currentVersionId ?? "");
  const [startDate, setStartDate] = useState(state.todayGymDay);
  const [trainerId, setTrainerId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const selectedVersion = activePlans.flatMap((p) => p.versions).find((v) => v.id === planVersionId);
  const previewEndDate = selectedVersion ? addDaysIso(startDate, selectedVersion.durationDays - 1) : "—";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = enrollMember({
      memberId,
      planVersionId,
      startDate,
      trainerId: trainerId || null,
    });
    if (!res.ok || !res.data) {
      setError(res.error ?? "Enrolment failed.");
      return;
    }
    router.push(`/members/${res.data.member.id}?enrolled=1&invoiceId=${encodeURIComponent(res.data.invoice.id)}`);
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Enrol student" subtitle="Start a new membership for a student you already have" backHref="/members" backLabel="Students" />

      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-8">
          <form onSubmit={handleSubmit} className="space-y-5">
          {activePlans.length === 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-3.5 text-xs"
            >
              <div>
                <p className="font-semibold text-[var(--color-warning-text)]">No active fee plans found</p>
                <p className="mt-0.5 text-[var(--color-text-secondary)]">
                  Create a fee plan first, then enrol the student.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {state.activeRole === "owner" ? (
                  <Link
                    href="/plans"
                    className="inline-flex min-h-9 items-center rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-accent-ink)]"
                  >
                    Create plan
                  </Link>
                ) : (
                  <span className="text-xs font-medium text-[var(--color-warning-text)]">
                    Ask a Super admin to create a plan
                  </span>
                )}
              </div>
            </div>
          ) : null}
          <MemberCombobox
            id="existing-member"
            label="Select student (required)"
            required
            value={memberId}
            onChange={(nextId) => setMemberId(nextId)}
            placeholder="Search student by name, code, or phone…"
            localOptions={state.members
              .filter((m) => m.status !== "anonymized")
              .map((m) => ({
                id: m.id,
                memberCode: m.memberCode,
                displayName: `${m.firstName} ${m.lastName}`,
                phone: m.phone,
                accessStatus: m.status,
              }))}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="enr-plan" className="mb-1 block text-sm font-medium">
                Active plan (required)
              </label>
              <select
                id="enr-plan"
                required
                value={planVersionId}
                onChange={(e) => setPlanVersionId(e.target.value)}
                className="min-h-11 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-sm text-[var(--color-text-primary)]"
              >
                {activePlans.length === 0 ? (
                  <option value="">No active plans — create one in Plans first</option>
                ) : (
                  activePlans.map((p) => {
                    const v = p.versions.find((ver) => ver.id === p.currentVersionId);
                    return (
                      <option key={p.id} value={p.currentVersionId}>
                        {p.name} — {v ? formatMoneyMinor(v.priceMinor, v.currency) : ""}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
            <div>
              <label htmlFor="enr-start" className="mb-1 block text-sm font-medium">
                Start date (required)
              </label>
              <input
                id="enr-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="field"
              />
            </div>
          </div>

          <div>
            <label htmlFor="enr-trainer" className="mb-1 block text-sm font-medium">
              Assign instructor (optional)
            </label>
            <select
              id="enr-trainer"
              value={trainerId}
              onChange={(e) => setTrainerId(e.target.value)}
              className="field bg-[var(--color-bg-subtle)]"
            >
              <option value="">No instructor</option>
              {state.trainers
                .filter((t) => t.status === "active")
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </div>

          <Notice tone="error" className="p-2.5 text-xs font-medium">{error}</Notice>

          <Button type="submit" disabled={!planVersionId} className="w-full">
            Confirm enrolment &amp; create invoice
          </Button>
        </form>
      </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-3">
          <CardTitle className="text-sm">Live Enrolment Summary</CardTitle>
          <dl className="space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Inclusive end date</dt>
              <dd className="font-semibold text-[var(--color-text-primary)] tabular-nums">{previewEndDate}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-[var(--color-border)] pb-2">
              <dt className="text-[var(--color-text-secondary)]">Open invoice total</dt>
              <dd className="font-semibold text-[var(--color-accent-text)] tabular-nums">
                {selectedVersion ? formatMoneyMinor(selectedVersion.priceMinor, selectedVersion.currency) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--color-text-secondary)]">Billing mode</dt>
              <dd className="text-[var(--color-text-primary)]">Instant open invoice</dd>
            </div>
          </dl>
        </Card>

        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Front-Desk Checklist</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>For a new student, use Add student.</li>
            <li>Every plan version locks price and duration at enrolment time.</li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}

/** "Add student" opens the one-page form. A student already on file gets just the enrolment. */
function EnrollRoute() {
  const searchParams = useSearchParams();
  if (!searchParams.get("memberId")) {
    return (
      <div className="space-y-5">
        <PageHeader title="Add student" subtitle="Details, batch, fee and payment in one place" backHref="/members" backLabel="Students" />
        <MemberAddWorkspace />
      </div>
    );
  }
  return isDemoMode() ? <DemoEnrollContent /> : <ServerEnrollContent />;
}

export default function EnrollPage() {
  return (
    <Suspense fallback={<SkeletonLines label="Loading enrolment" lines={6} />}>
      <EnrollRoute />
    </Suspense>
  );
}
