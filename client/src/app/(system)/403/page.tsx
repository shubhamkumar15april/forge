import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";

export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Access denied" backHref="/overview" backLabel="Studio Desk" />
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <CardTitle>403 — Forbidden</CardTitle>
          <StatusBadge tone="danger" label="Restricted" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          Your signed-in role does not have permission to view this page or perform this action.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild allowOffline>
            <Link href="/overview">Return to Studio Desk</Link>
          </Button>
          <Button asChild variant="secondary" allowOffline>
            <Link href="/portal">Go to Portal</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
