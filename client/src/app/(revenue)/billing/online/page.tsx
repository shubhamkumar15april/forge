"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Settings } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge, type ForgeStatusTone } from "@/components/ui/status-badge";
import { demoAutopay, demoLinks } from "@/demo/online-payments";
import { canOpenPage } from "@/lib/access/permissions";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { formatMoneyMinor } from "@/lib/format";
import { AUTOPAY_STATUS, LINK_STATUS, shortDate, type Autopay, type PaymentLink } from "@/lib/online-payments";
import { cn } from "@/lib/utils";
import { useMounted } from "@/lib/use-mounted";

type Tab = "links" | "autopay";
interface Row { id: string; href: string; name: string; code: string; detail: string; amount: string; badge: { tone: ForgeStatusTone; label: string } }
interface Loaded { rows: Row[]; next: string | null }

const linkRow = (l: PaymentLink): Row => ({
  id: l.id, href: `/billing/invoices/${l.invoiceId}`, name: l.memberName ?? "", code: l.memberCode ?? "", amount: formatMoneyMinor(l.amountMinor, l.currency),
  detail: `${l.invoiceNumber} · made ${shortDate(l.createdAt)}${l.status === "created" ? ` · open until ${shortDate(l.expiresAt)}` : ""}`,
  badge: LINK_STATUS[l.status] ?? { tone: "neutral", label: l.status },
});
const autopayRow = (a: Autopay): Row => ({
  id: a.id, href: `/members/${a.memberId}`, name: a.memberName ?? "", code: a.memberCode ?? "", amount: formatMoneyMinor(a.amountMinor, a.currency),
  detail: [a.planName, a.nextChargeAt ? `next charge ${shortDate(a.nextChargeAt)}` : null, `${a.paidCount} paid`].filter(Boolean).join(" · "),
  badge: AUTOPAY_STATUS[a.status] ?? { tone: "neutral", label: a.status },
});

export default function OnlinePaymentsPage() {
  const demo = isDemoMode();
  const mounted = useMounted();
  const { user, authenticated, apiFetch } = useSession();
  const [tab, setTab] = useState<Tab>("links");
  const [lists, setLists] = useState<Partial<Record<Tab, Loaded>>>(demo ? { links: { rows: demoLinks.map(linkRow), next: null }, autopay: { rows: demoAutopay.map(autopayRow), next: null } } : {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async (which: Tab, cursor?: string): Promise<Loaded> => {
    const query = `limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    if (which === "links") {
      const { data } = await apiFetch<{ items: PaymentLink[]; nextCursor: string | null }>(`/api/v1/payment-links?${query}`);
      return { rows: data.items.map(linkRow), next: data.nextCursor };
    }
    const { data } = await apiFetch<{ items: Autopay[]; nextCursor: string | null }>(`/api/v1/autopay?${query}`);
    return { rows: data.items.map(autopayRow), next: data.nextCursor };
  }, [apiFetch]);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    read(tab)
      .then((loaded) => { if (active) { setLists((old) => ({ ...old, [tab]: loaded })); setError(null); } })
      .catch((problem) => { if (active) setError(problem instanceof ApiProblemError ? problem.message : "Online payments could not be loaded."); });
    return () => { active = false; };
  }, [authenticated, demo, read, tab]);

  const current = mounted ? lists[tab] : undefined;
  const more = async () => {
    if (!current?.next) return;
    setBusy(true);
    try {
      const next = await read(tab, current.next);
      setLists((old) => ({ ...old, [tab]: { rows: [...current.rows, ...next.rows], next: next.next } }));
    } catch (problem) {
      setError(problem instanceof ApiProblemError ? problem.message : "More could not be loaded.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Online payments" subtitle="Payment links and autopay with Razorpay" backHref="/billing" backLabel="Billing"
        actions={demo || canOpenPage(user, "/settings/integrations") ? (
          <Button asChild size="sm" variant="secondary"><Link href="/settings/integrations"><Settings className="h-3.5 w-3.5" aria-hidden="true" /><span>Razorpay settings</span></Link></Button>
        ) : null} />
      <div role="tablist" aria-label="Online payments" className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-1 text-xs font-medium">
        {([["links", "Payment links"], ["autopay", "Autopay"]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" id={`tab-${key}`} aria-controls="online-panel" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cn("min-h-9 rounded-md px-3", tab === key ? "bg-[var(--color-bg-surface)] font-semibold shadow-xs" : "text-[var(--color-text-secondary)]")}>{label}</button>
        ))}
      </div>
      <Notice tone="error">{error}</Notice>
      <Card id="online-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {!current && !error ? <SkeletonRows label="online payments" rows={4} /> : null}
        {current?.rows.length === 0 ? (
          <EmptyState
            title={tab === "links" ? "No payment links yet" : "Nobody is on autopay yet"}
            description={
              tab === "links"
                ? "Open an unpaid invoice and choose Make link."
                : "Open a student and choose Set up autopay."
            }
          />
        ) : null}
        <ul className="divide-y divide-[var(--color-border)]">
          {current?.rows.map((row) => (
            <li key={row.id}>
              <Link href={row.href} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 hover:bg-[var(--color-bg-subtle)]/50">
                <span className="min-w-0 flex-1 basis-48">
                  <span className="block truncate text-sm font-semibold">{row.name} <span className="font-normal text-[var(--color-text-secondary)]">{row.code}</span></span>
                  <span className="block text-xs text-[var(--color-text-secondary)]">{row.detail}</span>
                </span>
                <span className="text-sm font-semibold tabular-nums">{row.amount}</span>
                <StatusBadge tone={row.badge.tone} label={row.badge.label} />
              </Link>
            </li>
          ))}
        </ul>
        {current?.next ? <div className="flex justify-center border-t border-[var(--color-border)] pt-3"><Button type="button" size="sm" variant="secondary" loading={busy} onClick={() => void more()}>Load more</Button></div> : null}
      </Card>
    </div>
  );
}
