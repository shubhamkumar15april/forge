"use client";

import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { homePage } from "@/lib/access/permissions";

export function NotFoundContent() {
  const demo = isDemoMode();
  const { user, authenticated } = useSession();
  const home = demo ? "/overview" : homePage(user);
  const primaryHref = !demo && !authenticated ? "/login" : home;
  const primaryLabel =
    !demo && !authenticated ? "Sign in" : home === "/portal" ? "Portal" : home === "/overview" ? "Studio Desk" : "Home";

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Page not found" backHref={primaryHref} backLabel={primaryLabel} />
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <CardTitle>404 — Not found</CardTitle>
          <StatusBadge tone="neutral" label="Unavailable" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          The requested page or record does not exist or is outside your active branch scope.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild allowOffline>
            <Link href={primaryHref}>{primaryLabel}</Link>
          </Button>
          {demo ? (
            <Button asChild variant="secondary" allowOffline>
              <Link href="/portal">Portal</Link>
            </Button>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
