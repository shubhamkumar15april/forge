"use client";

import React, { useEffect, useState } from "react";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useChatApi } from "@/lib/chat/admin-api";

/** The app login and group chats of a student who is about to be added. */
export interface NewStudentChoices { createLogin: boolean; chatGroupIds: string[] }
export const NEW_STUDENT_CHOICES: NewStudentChoices = { createLogin: true, chatGroupIds: [] };

export function NewStudentOptions({ value, onChange, skipGroupId }: {
  value: NewStudentChoices; onChange: (value: NewStudentChoices) => void;
  /** A group the form already offers on its own, such as the chosen batch's. */
  skipGroupId?: string;
}) {
  const api = useChatApi();
  const { user, authenticated } = useSession();
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const mayList = api.demo || (authenticated && can(user, "chat.view"));

  useEffect(() => {
    if (!mayList) return;
    let active = true;
    // The student can always be added to a chat later, so a failed list is not worth an error.
    api.groups().then((result) => active && setGroups(result.groups.filter((g) => g.students !== null)), () => undefined);
    return () => { active = false; };
  }, [api, mayList]);

  const shown = groups.filter((g) => g.id !== skipGroupId);

  return (
    <div className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]/40 px-4 py-2.5">
      {api.demo ? null : (
        <div>
          <label className="flex min-h-10 items-center gap-3 text-sm font-medium">
            <input type="checkbox" className="size-4 shrink-0" aria-describedby="student-login-help" checked={value.createLogin} onChange={(e) => onChange({ ...value, createLogin: e.target.checked })} />
            Create a student app login
          </label>
          <p id="student-login-help" className="pl-7 text-xs text-[var(--color-text-secondary)]">The username is the email above, and the first password is the mobile number without the country code.</p>
        </div>
      )}
      {shown.length ? (
        <details className={api.demo ? undefined : "border-t border-[var(--color-border)] pt-1.5"}>
          <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">Other group chats (optional)</summary>
          <p className="mb-1 text-xs text-[var(--color-text-secondary)]">Everyone is in the whole-academy group already.</p>
          <div className="grid max-h-44 gap-x-4 overflow-y-auto pb-1 sm:grid-cols-2">
            {shown.map((group) => (
              <label key={group.id} className="flex min-h-10 items-center gap-3 text-sm">
                <input type="checkbox" className="size-4 shrink-0" checked={value.chatGroupIds.includes(group.id)}
                  onChange={(e) => onChange({ ...value, chatGroupIds: e.target.checked ? [...value.chatGroupIds, group.id] : value.chatGroupIds.filter((x) => x !== group.id) })} />
                {group.name}
              </label>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** Says on the student's profile what happened to their login. */
export function rememberLoginResult(memberId: string, result: { status: string; reason?: string } | undefined) {
  try {
    if (result?.status === "skipped" && result.reason) window.sessionStorage.setItem(`forge.loginNote.${memberId}`, result.reason);
  } catch {
    // Private windows may refuse storage; the profile still shows that there is no login.
  }
}
