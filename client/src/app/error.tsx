"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copyDigest = async () => {
    if (!error.digest) return;
    try {
      await navigator.clipboard.writeText(error.digest);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable outside secure contexts.
    }
  };

  return (
    <div className="mx-auto max-w-lg py-8">
      <Card className="space-y-4">
        <div role="alert" className="space-y-2">
          <CardTitle>Something went wrong</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            An unexpected rendering error occurred. Try reloading this view, or head back to the Studio Desk.
          </p>
        </div>

        {error.digest ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 py-2 text-xs">
            <span className="font-mono text-[var(--color-text-secondary)]">
              Reference: <strong className="text-[var(--color-text-primary)]">{error.digest}</strong>
            </span>
            <Button type="button" size="sm" variant="secondary" onClick={() => void copyDigest()}>
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{copied ? "Copied" : "Copy ref"}</span>
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={reset}>
            Retry
          </Button>
          <Button asChild variant="secondary">
            <Link href="/overview">Back to Studio Desk</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
