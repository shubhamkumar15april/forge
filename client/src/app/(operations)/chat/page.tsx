"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatStudents } from "@/components/chat/chat-students";
import { DemoThread, LiveThread } from "@/components/chat/thread";
import { useChatApi, type ChatGroup } from "@/lib/chat/admin-api";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";

function Chat() {
  const api = useChatApi();
  const { user, authenticated } = useSession();
  const { state: demoState } = useDemoStore();
  const me = api.demo ? { role: demoState.activeRole } : user;
  const asked = useSearchParams().get("group");

  const [groups, setGroups] = useState<ChatGroup[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [chosen, setChosen] = useState<string | null>(asked);
  const [showStudents, setShowStudents] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.groups().then((result) => {
    setGroups(result.groups);
    setAvailable(result.available);
  }, (problem: unknown) => setError(problem instanceof Error ? problem.message : "Could not load the group chats.")), [api]);

  useEffect(() => {
    if (api.demo || authenticated) void load();
  }, [api, authenticated, load]);

  const group = groups?.find((item) => item.id === chosen) ?? null;
  const canManage = can(me, "chat.manage");
  const [name, setName] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name?.trim()) return;
    void act(async () => {
      const made = await api.create(name.trim());
      setName(null);
      setChosen(made.id);
      // A new group is empty, so go straight to adding students.
      setShowStudents(true);
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Group Chat" subtitle="One group for every batch, one for the whole academy, and any you make" />
      {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {!available ? <p role="status" className="rounded-lg bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">Messages only work on the live academy site. You can still choose who is in each group here.</p> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
        <Card className={`h-fit p-2 ${group ? "hidden lg:block" : ""}`}>
          {canManage && !api.demo ? (name === null ? (
            <Button type="button" size="sm" className="mb-2 min-h-11 w-full" onClick={() => setName("")}>New group</Button>
          ) : (
            <form className="mb-2 space-y-2 p-1" onSubmit={create}>
              <label className="block text-sm font-medium">Group name
                <input autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-md border border-[var(--color-border)] bg-transparent px-3 text-sm" />
              </label>
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={!name.trim()} loading={busy}>Create group</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>Cancel</Button>
              </div>
            </form>
          )) : null}
          {!groups ? <p className="p-2 text-sm text-[var(--color-text-secondary)]">Loading groups…</p>
            : !groups.length ? <p className="p-2 text-sm text-[var(--color-text-secondary)]">No groups yet. Every batch you create gets one.</p> : (
              <ul aria-label="Groups">
                {groups.map((item) => (
                  <li key={item.id}>
                    <button type="button" aria-current={item.id === chosen ? "true" : undefined} onClick={() => { setChosen(item.id); setShowStudents(false); }}
                      className={`min-h-11 w-full rounded-lg px-3 py-2 text-left hover:bg-[var(--color-bg-hover)] ${item.id === chosen ? "bg-[var(--color-accent-soft)]" : ""}`}>
                      <span className="block text-sm font-semibold">{item.name}</span>
                      <span className="block text-xs text-[var(--color-text-secondary)]">
                        {item.students === null ? "Every student" : `${item.students} student${item.students === 1 ? "" : "s"}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </Card>
        {group ? (
          <Card className="flex min-h-[60vh] flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button type="button" className="min-h-11 text-sm font-semibold underline lg:hidden" onClick={() => setChosen(null)}>All groups</button>
                <h2 className="text-base font-bold">{group.name}</h2>
              </div>
              <div className="flex flex-wrap gap-2">
              {group.custom && canManage ? (
                <Button type="button" size="sm" variant="ghost" className="min-h-11" loading={busy} onClick={() => {
                  if (confirming !== group.id) return setConfirming(group.id);
                  void act(async () => { await api.destroy(group.id); setChosen(null); setConfirming(null); });
                }}>{confirming === group.id ? "Delete this group for everyone?" : "Delete group"}</Button>
              ) : null}
              {group.students === null ? null : (
                <button type="button" aria-pressed={showStudents} onClick={() => setShowStudents(!showStudents)}
                  className="min-h-11 rounded-lg border border-[var(--color-border)] px-3 text-sm font-semibold">
                  {showStudents ? "Back to messages" : `Students (${group.students})`}
                </button>
              )}
              </div>
            </div>
            {showStudents ? <ChatStudents key={group.id} api={api} groupId={group.id} canManage={canManage} onChange={() => void load()} />
              : api.demo ? <DemoThread key={group.id} />
                : available ? <LiveThread key={group.id} api={api} groupId={group.id} />
                  : <p className="text-sm text-[var(--color-text-secondary)]">No messages to show here.</p>}
          </Card>
        ) : <Card className="hidden h-fit lg:block"><p className="text-sm text-[var(--color-text-secondary)]">Choose a group to read and write.</p></Card>}
      </div>
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense fallback={<p className="text-sm text-[var(--color-text-secondary)]">Loading group chats...</p>}>
      <Chat />
    </Suspense>
  );
}
