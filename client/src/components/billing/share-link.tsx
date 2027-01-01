"use client";

import React, { useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { whatsAppShare } from "@/lib/online-payments";

/** A payment address with the two ways staff pass it on. */
export function ShareLink({ url, message, phone, label }: { url: string; message: string; phone?: string | null; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input readOnly aria-label={label} value={url} onFocus={(e) => e.target.select()}
        className="min-h-9 min-w-0 flex-1 basis-52 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-2.5 font-mono text-xs" />
      <Button type="button" size="sm" variant="secondary" onClick={() => {
        void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
      }}>
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </Button>
      <Button asChild size="sm" variant="secondary">
        <a href={whatsAppShare(phone, `${message} ${url}`)} target="_blank" rel="noopener noreferrer">
          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>WhatsApp</span>
        </a>
      </Button>
    </div>
  );
}
