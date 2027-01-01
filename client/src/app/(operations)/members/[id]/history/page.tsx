"use client";

import React, { use, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonLines } from "@/components/ui/skeleton";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";

interface ServerHistoryResponse {
  memberships: { id: string; startDate: string; endDate: string; status: string }[];
  events: { id: string; membershipId: string; type: string; occurredOn: string; payloadJson: string }[];
}

function ServerMemberHistoryView({ id }: { id: string }) {
  const { authenticated, apiFetch } = useSession();
  const [history, setHistory] = useState<ServerHistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    void apiFetch<ServerHistoryResponse>(`/api/v1/members/${id}/history`)
      .then(({ data }) => {
        if (active) setHistory(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiProblemError ? err.message : "Failed to load history.");
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  return (
    <div className="space-y-6">
      <PageHeader title="Enrolment & Event History" subtitle={`Student #${id.slice(0, 8)}`} backHref={`/members/${id}`} backLabel="Student profile" />
      <Notice tone="error">{error}</Notice>

      <Card className="space-y-3">
        <CardTitle>Enrolments</CardTitle>
        {!history && !error ? (
          <SkeletonLines label="Loading enrolments" lines={3} />
        ) : !history || history.memberships.length === 0 ? (
          <EmptyState title="No enrolments recorded" />
        ) : (
          <ul className="space-y-2 text-sm">
            {history.memberships.map((m) => (
              <li key={m.id} className="flex justify-between rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                <span className="tabular-nums">
                  {m.startDate} – {m.endDate}
                </span>
                <span className="font-medium capitalize">{m.status}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <CardTitle>Enrolment events (append-only)</CardTitle>
        {!history && !error ? (
          <SkeletonLines label="Loading lifecycle events" lines={3} />
        ) : !history || history.events.length === 0 ? (
          <EmptyState title="No lifecycle events recorded" />
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {history.events.map((ev) => (
              <li key={ev.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
                <span>
                  <strong className="capitalize">{ev.type.replaceAll("_", " ")}</strong>{" "}
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    {(() => {
                      try {
                        const parsed = JSON.parse(ev.payloadJson) as Record<string, unknown>;
                        const parts = Object.entries(parsed)
                          .filter(([, v]) => v !== null && v !== undefined && v !== "")
                          .map(([k, v]) => `${k}: ${String(v)}`);
                        return parts.length > 0 ? `· ${parts.join(" · ")}` : "";
                      } catch {
                        return ev.payloadJson === "{}" ? "" : `· ${ev.payloadJson}`;
                      }
                    })()}
                  </span>
                </span>
                <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">{ev.occurredOn}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DemoMemberHistoryView({ id }: { id: string }) {
  const { state } = useDemoStore();
  const member = state.members.find((m) => m.id === id);
  const memberships = state.memberships.filter((m) => m.memberId === id);
  const events = state.membershipEvents.filter((e) => memberships.some((m) => m.id === e.membershipId));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enrolment & Event History"
        subtitle={member ? `${member.firstName} ${member.lastName} (${member.memberCode})` : id}
        backHref={`/members/${id}`}
        backLabel="Student profile"
      />

      <Card className="space-y-3">
        <CardTitle>Enrolments</CardTitle>
        {memberships.length === 0 ? (
          <EmptyState title="No enrolments recorded" />
        ) : (
          <ul className="space-y-2 text-sm">
            {memberships.map((m) => (
              <li key={m.id} className="flex justify-between rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                <span className="tabular-nums">
                  {m.startDate} – {m.endDate}
                </span>
                <span className="font-medium capitalize">{m.status}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardTitle>Enrolment events (append-only)</CardTitle>
        {events.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--color-text-secondary)]">No lifecycle events recorded.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {events.map((ev) => (
              <li key={ev.id} className="flex justify-between border-b border-[var(--color-border)] pb-2">
                <span>
                  <strong className="capitalize">{ev.type}</strong> — {ev.detail}
                </span>
                <span className="tabular-nums text-xs text-[var(--color-text-secondary)]">{ev.occurredOn}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export default function MemberHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoMemberHistoryView id={id} /> : <ServerMemberHistoryView id={id} />;
}
