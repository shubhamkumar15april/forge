"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { DailySummaryView } from "@/components/notifications/daily-summary-view";
import { DeviceAlerts } from "@/components/notifications/device-alerts";
import { NotificationLine, notificationHref } from "@/components/notifications/notification-line";
import { NotificationSettings } from "@/components/notifications/notification-settings";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonLines, SkeletonRows } from "@/components/ui/skeleton";
import { demoNotifications } from "@/demo/notifications";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { useDemoStore } from "@/demo/demo-store";
import type { NotificationPage, StaffNotification } from "@/lib/notifications";
import { useMounted } from "@/lib/use-mounted";

type Kind = "" | "daily_summary";
const problemText = (error: unknown) => error instanceof ApiProblemError ? error.message : "Notifications could not be loaded. Try again.";

function OneNotification({ id }: { id: string }) {
  const demo = isDemoMode();
  const { apiFetch, authenticated } = useSession();
  const [item, setItem] = useState<StaffNotification | null>(() => demo ? demoNotifications().items.find((i) => i.id === id) ?? null : null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    apiFetch<StaffNotification>(`/api/v1/notifications/${encodeURIComponent(id)}`)
      .then(({ data }) => { if (active) setItem(data); })
      .catch((problem) => { if (active) setError(problemText(problem)); });
    return () => { active = false; };
  }, [apiFetch, authenticated, demo, id]);
  return (
    <div className="space-y-4">
      <PageHeader title={item?.kind === "daily_summary" || !item ? "Nightly summary" : "Notification"} backHref="/notifications" backLabel="Notifications" />
      <Notice tone="error">{error}</Notice>
      {!item && !error ? <SkeletonLines label="Loading notification" lines={5} /> : null}
      {item?.kind === "daily_summary" && item.data ? <DailySummaryView item={item} /> : item ? <Card><NotificationLine item={item} unread={false} /></Card> : null}
    </div>
  );
}

function AllNotifications() {
  const demo = isDemoMode();
  const { apiFetch, authenticated, user, branches, setUnreadNotifications } = useSession();
  const demoStore = useDemoStore();
  const [kind, setKind] = useState<Kind>("");
  const [pages, setPages] = useState<Partial<Record<Kind, NotificationPage>>>(() => {
    if (!demo) return {};
    const all = demoNotifications();
    return { "": all, daily_summary: { ...all, items: all.items.filter((i) => i.kind === "daily_summary") } };
  });
  const [readAt, setReadAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isOwner = demo ? demoStore.state.activeRole === "owner" : user?.role === "owner";

  const read = useCallback(async (which: Kind, cursor?: string) =>
    (await apiFetch<NotificationPage>(`/api/v1/notifications?limit=30${which ? `&kind=${which}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { fresh: !cursor })).data, [apiFetch]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    read(kind)
      .then((page) => {
        if (!active) return;
        setPages((old) => ({ ...old, [kind]: page }));
        setError(null);
        if (kind) return;
        // What was new stays marked until the person leaves the page.
        setReadAt((before) => before || (page.readAt ? Date.parse(page.readAt) : 0));
        setUnreadNotifications(0);
        if (page.items[0] && (!page.readAt || page.items[0].createdAt > page.readAt)) void apiFetch("/api/v1/notifications/read", { method: "POST", body: {} }).catch(() => {});
      })
      .catch((problem) => { if (active) setError(problemText(problem)); });
    return () => { active = false; };
  }, [apiFetch, authenticated, demo, kind, read, setUnreadNotifications]);

  const page = pages[kind];
  const seen = demo ? Date.parse(pages[""]?.readAt ?? "") : readAt;
  const more = async () => {
    if (!page?.nextCursor) return;
    setBusy(true);
    try {
      const next = await read(kind, page.nextCursor);
      setPages((old) => ({ ...old, [kind]: { ...next, readAt: page.readAt, items: [...page.items, ...next.items] } }));
    } catch (problem) {
      setError(problemText(problem));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Notifications" subtitle="Every payment as it arrives, and one summary each night" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="space-y-3">
          <SegmentedControl
            label="Show"
            value={kind}
            onChange={setKind}
            options={[
              { value: "", label: "Everything" },
              { value: "daily_summary", label: "Nightly summaries" },
            ]}
          />
          <Notice tone="error">{error}</Notice>
          {!page && !error ? <SkeletonRows label="Loading notifications" rows={4} /> : null}
          {page?.items.length === 0 ? (
            <EmptyState
              title={kind ? "No nightly summaries yet" : "No notifications yet"}
              description={kind ? "The first summary arrives tonight." : "Payments will show up here as they arrive."}
            />
          ) : null}
          <ul className="divide-y divide-[var(--color-border)]">
            {page?.items.map((item) => (
              <li key={item.id}>
                <Link href={notificationHref(item)} className="block rounded-lg px-1 py-3 hover:bg-[var(--color-bg-subtle)]/60">
                  <NotificationLine item={item} unread={!kind && Boolean(seen) && Date.parse(item.createdAt) > seen} showBranch={isOwner && branches.length > 1} />
                </Link>
              </li>
            ))}
          </ul>
          <ListFooter
            shown={page?.items.length ?? 0}
            hasMore={Boolean(page?.nextCursor)}
            loading={busy}
            onMore={() => void more()}
            label="Load more"
          />
        </Card>
        <div className="space-y-4">
          <DeviceAlerts />
          {isOwner ? <NotificationSettings /> : null}
        </div>
      </div>
    </div>
  );
}

function Notifications() {
  const open = useSearchParams().get("open");
  const mounted = useMounted();
  if (!mounted) return null;
  return open ? <OneNotification key={open} id={open} /> : <AllNotifications />;
}

export default function NotificationsPage() {
  return <Suspense fallback={null}><Notifications /></Suspense>;
}
