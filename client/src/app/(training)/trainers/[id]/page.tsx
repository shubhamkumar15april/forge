"use client";

import React, { use, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { SummaryCard } from "@/components/ui/summary-card";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface ServerTrainerDetail {
  id: string;
  name: string;
  specialty: string;
  email: string | null;
  phone: string | null;
  status: string;
}

interface ServerAvailability {
  id: string;
  startsAt: string;
  endsAt: string;
}

interface ServerMemberOpt {
  id: string;
  memberCode: string;
  displayName: string;
}

interface ServerClassOpt {
  id: string;
  name: string;
  startsAt: string;
}

function ServerTrainerDetailView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const [trainer, setTrainer] = useState<ServerTrainerDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<ServerAvailability[]>([]);
  const [assignedMembers, setAssignedMembers] = useState<ServerMemberOpt[]>([]);
  const [classes, setClasses] = useState<ServerClassOpt[]>([]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<ServerTrainerDetail>(`/api/v1/trainers/${id}`),
      apiFetch<{ items: ServerAvailability[] }>(`/api/v1/trainers/${id}/availability`),
      apiFetch<{ items: ServerMemberOpt[] }>(`/api/v1/members?trainerId=${id}&limit=50`).catch(() => ({
        data: { items: [] as ServerMemberOpt[] },
      })),
      apiFetch<{ items: ServerClassOpt[] }>(`/api/v1/classes?trainerId=${id}`),
    ])
      .then(([tr, av, mem, cls]) => {
        if (!active) return;
        setTrainer(tr.data);
        setAvailability(av.data.items);
        setAssignedMembers(mem.data.items);
        setClasses(cls.data.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load instructor details.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!trainer) {
    return (
      <div className="space-y-4">
        <PageHeader title="Instructor" backHref="/trainers" backLabel="Instructors" />
        {loadError ? (
          <Notice tone="error">{loadError}</Notice>
        ) : (
          <SkeletonLines label="Loading instructor details" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email ?? "No email"} · ${trainer.phone ?? "No phone"}`}
        backHref="/trainers"
        backLabel="Instructors"
      />

      <div className="stat-strip grid-cols-1 sm:grid-cols-3">
        <SummaryCard label="Availability windows" value={availability.length} />
        <SummaryCard label="Assigned students" value={assignedMembers.length} />
        <SummaryCard label="Scheduled classes" value={classes.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3">
          <CardTitle>Availability windows</CardTitle>
          {availability.length === 0 ? (
            <EmptyState title="No availability published" description="No recurring availability slots published." />
          ) : (
            <ul className="space-y-2 text-xs">
              {availability.map((av) => (
                <li key={av.id} className="tabular-nums rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                  {new Date(av.startsAt).toLocaleString()} – {new Date(av.endsAt).toLocaleString()}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Assigned students ({assignedMembers.length})</CardTitle>
          {assignedMembers.length === 0 ? (
            <EmptyState title="No students assigned" />
          ) : (
            <ul className="space-y-2 text-sm">
              {assignedMembers.map((m) => (
                <li key={m.id} className="flex items-center gap-2.5">
                  <Avatar name={m.displayName} />
                  <Link href={`/members/${m.id}`} className="text-[var(--color-accent-text)] hover:underline">
                    {m.displayName} ({m.memberCode})
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          {classes.length === 0 ? (
            <EmptyState title="No classes scheduled" />
          ) : (
            <ul className="space-y-2 text-sm">
              {classes.map((c) => (
                <li key={c.id} className="border-b border-[var(--color-border)] pb-2 last:border-b-0">
                  <Link href={`/classes/${c.id}`} className="font-medium text-[var(--color-accent-text)] hover:underline">
                    {c.name}
                  </Link>
                  <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">{c.startsAt}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function DemoTrainerDetailView({ id }: { id: string }) {
  const { state } = useDemoStore();
  const trainer = state.trainers.find((t) => t.id === id);

  if (!trainer) {
    return <PageHeader title="Instructor not found" backHref="/trainers" backLabel="Instructors" />;
  }

  const assigned = state.trainerAssignments
    .filter((a) => a.trainerId === trainer.id && a.assignedTo === null)
    .map((a) => state.members.find((m) => m.id === a.memberId))
    .filter(Boolean);

  const classes = state.classes.filter((c) => c.trainerId === trainer.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={trainer.name}
        subtitle={`${trainer.specialty} · ${trainer.email} · ${trainer.phone}`}
        backHref="/trainers"
        backLabel="Instructors"
      />

      <div className="stat-strip grid-cols-1 sm:grid-cols-3">
        <SummaryCard label="Availability windows" value={trainer.availability.length} />
        <SummaryCard label="Assigned students" value={assigned.length} />
        <SummaryCard label="Scheduled classes" value={classes.length} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3">
          <CardTitle>Availability windows</CardTitle>
          {trainer.availability.length === 0 ? (
            <EmptyState title="No availability published" />
          ) : (
            <ul className="space-y-2 text-xs">
              {trainer.availability.map((av) => (
                <li key={av.id} className="tabular-nums rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                  {av.startsAt} – {av.endsAt}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Assigned students ({assigned.length})</CardTitle>
          {assigned.length === 0 ? (
            <EmptyState title="No students assigned" />
          ) : (
            <ul className="space-y-2 text-sm">
              {assigned.map((m) =>
                m ? (
                  <li key={m.id} className="flex items-center gap-2.5">
                    <Avatar name={`${m.firstName} ${m.lastName}`} />
                    <Link href={`/members/${m.id}`} className="text-[var(--color-accent-text)] hover:underline">
                      {m.firstName} {m.lastName} ({m.memberCode})
                    </Link>
                  </li>
                ) : null,
              )}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Scheduled classes ({classes.length})</CardTitle>
          {classes.length === 0 ? (
            <EmptyState title="No classes scheduled" />
          ) : (
            <ul className="space-y-2 text-sm">
              {classes.map((c) => (
                <li key={c.id} className="border-b border-[var(--color-border)] pb-2 last:border-b-0">
                  <Link href={`/classes/${c.id}`} className="font-medium text-[var(--color-accent-text)] hover:underline">
                    {c.name}
                  </Link>
                  <p className="tabular-nums text-xs text-[var(--color-text-secondary)]">{c.startsAt}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function TrainerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoTrainerDetailView id={id} /> : <ServerTrainerDetailView id={id} />;
}
