"use client";

import React from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, RotateCcw, X } from "lucide-react";
import { DeskLayoutControls } from "@/components/settings/desk-layout-controls";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import {
  ALL_DASHBOARD_SECTIONS,
  DEFAULT_QUICK_ACTION_HREFS,
  type WorkspacePreferences,
} from "@/lib/customization/preferences";

export function CustomizeDeskDialog({
  open,
  onOpenChange,
  demo,
  canSaveBranchDefaults,
  savingBranchDefaults,
  branchDefaults,
  deskSavedMsg,
  deskSavedErr,
  setDeskSavedMsg,
  setDeskSavedErr,
  updatePrefs,
  saveAsBranchDefaults,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  demo: boolean;
  canSaveBranchDefaults: boolean;
  savingBranchDefaults: boolean;
  branchDefaults: Partial<WorkspacePreferences> | null | undefined;
  deskSavedMsg: string | null;
  deskSavedErr: string | null;
  setDeskSavedMsg: (msg: string | null) => void;
  setDeskSavedErr: (msg: string | null) => void;
  updatePrefs: (updater: (prev: WorkspacePreferences) => WorkspacePreferences) => void;
  saveAsBranchDefaults: () => Promise<void>;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content className="glass-popover fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[min(94vw,36rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-3">
            <div>
              <Dialog.Title className="font-display text-base font-bold text-[var(--color-text-primary)]">
                Customize Studio Desk
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Show, hide, and reorder dashboard sections and Quick Action shortcuts.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close Studio Desk customizer"
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="mt-4 max-h-[65vh] space-y-5 overflow-y-auto pr-1">
            <DeskLayoutControls
              idPrefix="modal-desk"
              onStatusMessage={(msg) => {
                setDeskSavedErr(null);
                setDeskSavedMsg(msg);
              }}
            />

            <Notice tone="success" className="p-2 text-xs font-medium">{deskSavedMsg}</Notice>
            <Notice tone="error" className="p-2 text-xs font-medium">{deskSavedErr}</Notice>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
            <button
              type="button"
              onClick={() => {
                setDeskSavedMsg(null);
                setDeskSavedErr(null);
                const base = branchDefaults?.dashboard ?? {
                  sectionOrder: ALL_DASHBOARD_SECTIONS.map((s) => s.id),
                  hiddenSections: [],
                  hiddenKpis: [],
                  quickActionHrefs: [...DEFAULT_QUICK_ACTION_HREFS],
                };
                updatePrefs((prev) => ({ ...prev, dashboard: base }));
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset layout</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/settings/desk"
                onClick={() => onOpenChange(false)}
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-3 text-xs font-medium text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)]"
              >
                All settings
              </Link>
              {!demo && canSaveBranchDefaults ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={savingBranchDefaults}
                  onClick={async () => {
                    setDeskSavedMsg(null);
                    setDeskSavedErr(null);
                    try {
                      await saveAsBranchDefaults();
                      setDeskSavedMsg("Desk layout saved as default for all branch staff.");
                    } catch (err) {
                      setDeskSavedErr(err instanceof Error ? err.message : "Failed to save branch default.");
                    }
                  }}
                >
                  Save for branch
                </Button>
              ) : null}
              <Dialog.Close asChild>
                <Button type="button">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Done</span>
                </Button>
              </Dialog.Close>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
