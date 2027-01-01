"use client";

import React, { useState } from "react";
import { Building2, Check, ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuTrigger } from "@/components/ui/menu";
import { Notice } from "@/components/ui/notice";
import { useSession } from "@/lib/auth/session-context";
import { cn } from "@/lib/utils";

export function WorkspaceMenu({
  demo,
  workspaceName,
  activeMembersCount,
  online,
  role,
}: {
  demo: boolean;
  workspaceName: string;
  activeMembersCount: number | null;
  online: boolean;
  role: string | null;
}) {
  const { branches, switchBranch, createBranch } = useSession();
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [branchSubmitting, setBranchSubmitting] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  return (
    <Menu>
      <MenuTrigger>
        <button
          type="button"
          className="flex min-h-10 items-center gap-2 rounded-xl border border-transparent px-2 py-1 text-left transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-subtle)]"
        >
          <span className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] text-xs font-bold text-[var(--color-accent-text)]">
            {workspaceName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{workspaceName}</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--color-text-secondary)]" aria-hidden="true" />
            </div>
            <p className="flex items-center gap-1.5 text-xs text-[var(--color-text-secondary)]">
              <span
                className={cn("h-1.5 w-1.5 rounded-full", online ? "bg-[var(--color-success)]" : "bg-[var(--color-danger)]")}
                aria-hidden="true"
              />
              <span className="tabular-nums">
                {activeMembersCount !== null ? `${activeMembersCount} active` : "Active workspace"}
                {!demo && branches.length > 1 ? ` · ${branches.length} branches` : ""}
              </span>
            </p>
          </div>
        </button>
      </MenuTrigger>

      <MenuContent align="start" className="w-80">
        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          <div>
            <p className="text-sm font-semibold text-[var(--color-text-primary)]">
              {demo ? workspaceName : "Academy branches"}
            </p>
            <p className="text-xs text-[var(--color-text-secondary)]">
              {demo
                ? "Demo sandbox workspace"
                : `${branches.length || 1} accessible ${branches.length === 1 ? "location" : "locations"}`}
            </p>
          </div>
          {!demo && role === "owner" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setNewBranchOpen((v) => !v);
                setBranchError(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New branch</span>
            </Button>
          ) : null}
        </div>

        {!demo && newBranchOpen && role === "owner" ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newBranchName.trim()) return;
              setBranchSubmitting(true);
              setBranchError(null);
              try {
                const created = await createBranch({ name: newBranchName.trim() });
                setNewBranchName("");
                setNewBranchOpen(false);
                await switchBranch(created.id);
              } catch (err) {
                setBranchError(err instanceof Error ? err.message : "Failed to create branch.");
              } finally {
                setBranchSubmitting(false);
              }
            }}
            className="my-2 space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-2.5"
          >
            <label htmlFor="new-branch-name" className="block text-xs font-medium text-[var(--color-text-secondary)]">
              Create and switch to branch
            </label>
            <div className="flex gap-1.5">
              <input
                id="new-branch-name"
                required
                placeholder="e.g. Forge Downtown"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                className="field field-sm min-w-0 flex-1"
              />
              <Button type="submit" size="sm" loading={branchSubmitting}>
                Add
              </Button>
            </div>
            <Notice tone="error">{branchError}</Notice>
          </form>
        ) : null}

        {!demo && branches.length > 0 ? (
          <div className="my-1.5 max-h-56 space-y-1 overflow-y-auto border-t border-[var(--color-border)] pt-2">
            {branches.map((b) => (
              <button
                key={b.id}
                type="button"
                disabled={branchSubmitting}
                onClick={async () => {
                  if (b.isCurrent) return;
                  setBranchSubmitting(true);
                  try {
                    await switchBranch(b.id);
                  } finally {
                    setBranchSubmitting(false);
                  }
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors",
                  b.isCurrent
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-text-primary)]"
                    : "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-[var(--color-text-primary)]">{b.name}</span>
                    <span className="block text-xs text-[var(--color-text-secondary)] tabular-nums">
                      {b.activeMembers} active · {b.staffCount} staff · {b.currency}
                    </span>
                  </span>
                </span>
                {b.isCurrent ? <Check className="h-4 w-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
