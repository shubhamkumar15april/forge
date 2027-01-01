"use client";

import React, { useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { useSession } from "@/lib/auth/session-context";

export interface AppLogin { email: string; passwordIsMobile: boolean; disabled: boolean }
type Result = { status: "created" | "exists"; email: string } | { status: "skipped"; reason: string };

function takeNote(memberId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(`forge.loginNote.${memberId}`);
  } catch {
    return null;
  }
}

/** The student's app login, with a button for students added before logins were automatic. */
export function AppLoginCard({ memberId, login, canCreate, onCreated }: { memberId: string; login: AppLogin | null | undefined; canCreate: boolean; onCreated: () => Promise<unknown> }) {
  const { apiFetch } = useSession();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(() => takeNote(memberId));

  const create = async () => {
    setBusy(true);
    setNote(null);
    try {
      const { data } = await apiFetch<Result>(`/api/v1/members/${encodeURIComponent(memberId)}/app-login`, { method: "POST", body: {} });
      if (data.status === "skipped") setNote(data.reason);
      else {
        try { window.sessionStorage.removeItem(`forge.loginNote.${memberId}`); } catch { /* storage refused */ }
        await onCreated();
      }
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The login could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-2">
      <CardTitle className="flex items-center gap-2"><Smartphone className="size-4" aria-hidden="true" /> Student app login</CardTitle>
      {login ? (
        <p className="text-sm">
          Signs in with <strong className="break-all">{login.email}</strong>.{" "}
          {login.disabled ? "This login is switched off." : login.passwordIsMobile ? "The password is still their mobile number, without the country code." : "They have a password of their own."}
        </p>
      ) : (
        <>
          <p className="text-sm text-[var(--color-text-secondary)]">No app login yet.</p>
          {canCreate ? <Button type="button" size="sm" loading={busy} onClick={() => void create()}>Create app login</Button> : null}
        </>
      )}
      {note && !login ? <p role="alert" className="rounded-lg bg-[var(--color-warning-bg)] p-2 text-sm text-[var(--color-warning-text)]">{note}</p> : null}
    </Card>
  );
}
