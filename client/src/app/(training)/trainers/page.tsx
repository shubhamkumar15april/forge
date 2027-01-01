"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FormSheet } from "@/components/ui/form-sheet";
import { ListFooter, useShownRows } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { StatusBadge } from "@/components/ui/status-badge";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { ViewCustomizer } from "@/components/layout/section-customizer";
import { useCustomization } from "@/lib/customization/preferences";
import { cn } from "@/lib/utils";
import { can } from "@/lib/access/permissions";

interface ServerTrainerRow {
  id: string;
  name: string;
  specialty: string;
  email: string | null;
  status: string;
}

function formatStatusLabel(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
}

function ServerTrainersView() {
  const { user, authenticated, apiFetch } = useSession();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");
  const canManage = can(user, "instructors.manage");
  const [trainers, setTrainers] = useState<ServerTrainerRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await apiFetch<{ items: ServerTrainerRow[] }>("/api/v1/trainers");
      setTrainers(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to load instructors.");
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<{ items: ServerTrainerRow[] }>("/api/v1/trainers")
      .then(({ data }) => {
        if (!active) return;
        setTrainers(data.items);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load instructors.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/trainers", {
        method: "POST",
        body: { name: name.trim(), specialty: specialty.trim(), phone: phone.trim() || null, email: email.trim() || null },
      });
      setName("");
      setSpecialty("");
      setEmail("");
      setPhone("");
      setAdding(false);
      setToastMsg("Instructor created.");
      await load();
    } catch (err) {
      setFormError(err instanceof ApiProblemError ? err.message : "Failed to create instructor.");
    } finally {
      setSubmitting(false);
    }
  };

  const { rows: visibleTrainers, footer } = useShownRows(trainers, Math.max(1, trView.pageSize));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Instructors"
        subtitle="Instructor directory, availability, and assigned students"
        actions={
          <>
            <ViewCustomizer
              sectionKey="trainers"
              title="Instructors"
              columns={[
                { id: "specialty", label: "Specialty" },
                { id: "status", label: "Status badge" },
                { id: "email", label: "Email" },
              ]}
            />
            {canManage ? (
              <Button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setAdding(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add instructor</span>
              </Button>
            ) : null}
          </>
        }
      />

      <Notice tone="error">{error}</Notice>

      {trainers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No instructors registered yet."
          description={canManage ? "Add your first instructor to assign batches and classes." : "No instructors are listed for this branch yet."}
          action={
            canManage ? (
              <Button type="button" onClick={() => setAdding(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add instructor</span>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {visibleTrainers.map((tr) => (
              <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={tr.name} />
                    <div className="min-w-0">
                      <Link href={`/trainers/${tr.id}`} className="block truncate text-base font-semibold text-[var(--color-accent-text)] hover:underline">
                        {tr.name}
                      </Link>
                      {!trView.hiddenColumns.includes("specialty") ? (
                        <p className="truncate text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                      ) : null}
                    </div>
                  </div>
                  {!trView.hiddenColumns.includes("status") ? (
                    <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={formatStatusLabel(tr.status)} />
                  ) : null}
                </div>
                {!trView.hiddenColumns.includes("email") ? (
                  <p className="pl-12 text-xs text-[var(--color-text-secondary)]">{tr.email ?? "No email"}</p>
                ) : null}
              </Card>
            ))}
          </div>
          <ListFooter {...footer} label="Show more instructors" />
        </div>
      )}

      {canManage ? (
        <FormSheet
          open={adding}
          onOpenChange={setAdding}
          title="Add instructor"
          description="Register an instructor so they can be assigned to batches and sessions."
          error={formError}
        >
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label htmlFor="tr-name" className="mb-1 block text-xs font-medium">
                Name <RequiredMark />
              </label>
              <input
                id="tr-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Arjun Rao"
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="tr-spec" className="mb-1 block text-xs font-medium">
                Specialty <RequiredMark />
              </label>
              <input
                id="tr-spec"
                required
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                placeholder="Kathak, hip-hop, contemporary"
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="tr-phone" className="mb-1 block text-xs font-medium">
                Phone
              </label>
              <input
                id="tr-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919000000011"
                className="field w-full"
              />
            </div>
            <div>
              <label htmlFor="tr-email" className="mb-1 block text-xs font-medium">
                Email
              </label>
              <input
                id="tr-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="instructor@example.com"
                className="field w-full"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--color-border)] pt-3">
              <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Add instructor
              </Button>
            </div>
          </form>
        </FormSheet>
      ) : null}

      <Toast onClose={() => setToastMsg(null)}>{toastMsg}</Toast>
    </div>
  );
}

function DemoTrainersView() {
  const { state } = useDemoStore();
  const { getSectionView } = useCustomization();
  const trView = getSectionView("trainers");
  const { rows: visibleTrainers, footer } = useShownRows(state.trainers, Math.max(1, trView.pageSize));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Instructors"
        subtitle="Instructor directory, availability, and assigned students"
        actions={
          <ViewCustomizer
            sectionKey="trainers"
            title="Instructors"
            columns={[
              { id: "specialty", label: "Specialty" },
              { id: "status", label: "Status badge" },
              { id: "email", label: "Email & student count" },
            ]}
          />
        }
      />
      {state.trainers.length === 0 ? (
        <EmptyState icon={Users} title="No instructors registered yet." description="Instructors appear here once added." />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {visibleTrainers.map((tr) => {
              const assignedCount = state.trainerAssignments.filter(
                (a) => a.trainerId === tr.id && a.assignedTo === null,
              ).length;
              return (
                <Card key={tr.id} className={cn(trView.density === "compact" ? "space-y-1 p-3.5" : "space-y-2")}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={tr.name} />
                      <div className="min-w-0">
                        <Link href={`/trainers/${tr.id}`} className="block truncate text-base font-semibold text-[var(--color-accent-text)] hover:underline">
                          {tr.name}
                        </Link>
                        {!trView.hiddenColumns.includes("specialty") ? (
                          <p className="truncate text-xs text-[var(--color-text-secondary)]">{tr.specialty}</p>
                        ) : null}
                      </div>
                    </div>
                    {!trView.hiddenColumns.includes("status") ? (
                      <StatusBadge tone={tr.status === "active" ? "active" : "neutral"} label={formatStatusLabel(tr.status)} />
                    ) : null}
                  </div>
                  {!trView.hiddenColumns.includes("email") ? (
                    <p className="pl-12 text-xs text-[var(--color-text-secondary)]">
                      {tr.email} · {assignedCount} assigned student{assignedCount === 1 ? "" : "s"}
                    </p>
                  ) : null}
                </Card>
              );
            })}
          </div>
          <ListFooter {...footer} label="Show more instructors" />
        </div>
      )}
    </div>
  );
}

export default function TrainersPage() {
  return isDemoMode() ? <DemoTrainersView /> : <ServerTrainersView />;
}
