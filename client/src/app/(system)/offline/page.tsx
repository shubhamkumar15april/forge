"use client";

import React from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";

export default function OfflinePage() {
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Offline" subtitle="Network connectivity is required for Forge operations" />
      <Card>
        <div className="mb-3 flex items-center justify-between gap-2">
          <CardTitle>Connection unavailable</CardTitle>
          <StatusBadge tone="warning" label="Offline" />
        </div>
        <p className="text-sm text-[var(--color-text-secondary)]">
          You are offline. This action needs a connection. No student, booking, or financial records are cached on this
          device.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" allowOffline onClick={() => window.location.reload()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry connection</span>
          </Button>
          <Button asChild variant="secondary" allowOffline>
            <Link href="/overview">Go to Studio Desk</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
