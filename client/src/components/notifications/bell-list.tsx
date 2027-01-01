"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { NotificationLine, notificationHref } from "@/components/notifications/notification-line";
import { SkeletonRows } from "@/components/ui/skeleton";
import { demoNotifications } from "@/demo/notifications";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import type { NotificationPage } from "@/lib/notifications";

/** The newest notifications in the bell. Reading them clears the count. */
export function BellList({ onNavigate }: { onNavigate: () => void }) {
  const demo = isDemoMode();
  const { apiFetch, unreadNotifications, setUnreadNotifications, branches, user } = useSession();
  const [page, setPage] = useState<NotificationPage | null>(() => (demo ? demoNotifications() : null));
  const [failed, setFailed] = useState(false);
  const [hadUnread] = useState(unreadNotifications > 0);

  useEffect(() => {
    if (demo) return;
    let active = true;
    apiFetch<NotificationPage>("/api/v1/notifications?limit=6", { fresh: hadUnread })
      .then(({ data }) => {
        if (!active) return;
        setPage(data);
        if (!hadUnread) return;
        setUnreadNotifications(0);
        void apiFetch("/api/v1/notifications/read", { method: "POST", body: {} }).catch(() => {});
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [apiFetch, demo, hadUnread, setUnreadNotifications]);

  const readAt = page?.readAt ? Date.parse(page.readAt) : 0;
  return (
    <div className="space-y-1">
      {failed ? <p className="px-2.5 py-2 text-[var(--color-text-secondary)]">Notifications could not be loaded.</p> : null}
      {!page && !failed ? <SkeletonRows label="Loading notifications" rows={3} /> : null}
      {page?.items.length === 0 ? <p className="rounded-lg bg-[var(--color-bg-subtle)] px-2.5 py-2 text-[var(--color-text-secondary)]">Payments and the nightly summary will be here.</p> : null}
      {page?.items.slice(0, 6).map((item) => (
        <Link key={item.id} href={notificationHref(item)} onClick={onNavigate} className="block rounded-lg px-2 py-2 hover:bg-[var(--color-bg-hover)]">
          <NotificationLine item={item} unread={Date.parse(item.createdAt) > readAt} showBranch={user?.role === "owner" && branches.length > 1} clamp />
        </Link>
      ))}
      <Link href="/notifications" onClick={onNavigate} className="block rounded-lg px-2.5 py-2 text-center font-semibold text-[var(--color-accent-text)] hover:bg-[var(--color-bg-hover)]">See all notifications</Link>
    </div>
  );
}
