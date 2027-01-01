"use client";

import React, { useCallback, useEffect, useState } from "react";
import { UserMinus } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import { Button } from "@/components/ui/button";
import type { ChatApi, ChatStudent } from "@/lib/chat/admin-api";

/** Who is in one batch's chat. */
export function ChatStudents({ api, groupId, canManage, onChange }: { api: ChatApi; groupId: string; canManage: boolean; onChange: () => void }) {
  const [students, setStudents] = useState<ChatStudent[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.students(groupId).then(setStudents, (problem: unknown) => {
    setError(problem instanceof Error ? problem.message : "Could not load the students.");
  }), [api, groupId]);
  useEffect(() => { void load(); }, [load]);

  const change = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      onChange();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {canManage ? (
        <form className="flex items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (chosen) void change(async () => { await api.add(groupId, chosen); setChosen(""); });
        }}>
          <MemberCombobox label="Add a student to this chat" value={chosen} onChange={(id) => setChosen(id)} className="flex-1" />
          <Button type="submit" size="sm" disabled={!chosen} loading={busy}>Add</Button>
        </form>
      ) : null}
      {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-2 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {!students ? <p className="text-sm text-[var(--color-text-secondary)]">Loading…</p>
        : !students.length ? <p className="text-sm text-[var(--color-text-secondary)]">No students in this chat yet.</p> : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {students.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {s.firstName} {s.lastName} <span className="text-xs text-[var(--color-text-secondary)]">{s.memberCode}</span>
                  {s.hasLogin ? null : <span className="block text-xs text-[var(--color-warning-text)]">No app login yet, so they can&apos;t read it</span>}
                </span>
                {canManage ? (
                  <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${s.firstName} from the chat`} disabled={busy}
                    onClick={() => void change(() => api.remove(groupId, s.id))}>
                    <UserMinus className="size-3.5" aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
