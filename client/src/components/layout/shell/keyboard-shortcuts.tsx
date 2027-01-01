"use client";

import React, { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { canOpenPage } from "@/lib/access/permissions";
import type { NavActor } from "../nav-model";

const GO_TARGETS: { key: string; label: string; href: string }[] = [
  { key: "d", label: "Go to Studio Desk", href: "/overview" },
  { key: "m", label: "Go to Students", href: "/members" },
  { key: "b", label: "Go to Billing", href: "/billing" },
  { key: "a", label: "Go to Attendance", href: "/attendance" },
  { key: "c", label: "Go to Classes", href: "/classes" },
  { key: "r", label: "Go to Renewals", href: "/renewals" },
  { key: "s", label: "Go to Settings", href: "/settings" },
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    target.isContentEditable ||
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    Boolean(target.closest("[contenteditable='true']"))
  );
}

/**
 * Global keyboard navigation controller:
 * - `Ctrl/Cmd + K` or `/` opens Search
 * - `?` toggles the shortcuts dialog
 * - `G` then `D/M/B/A/C/R/S` jumps to permitted pages
 */
export function KeyboardShortcuts({
  actor,
  demo,
  helpOpen,
  onHelpOpenChange,
  onOpenSearch,
}: {
  actor: NavActor | null | undefined;
  demo: boolean;
  helpOpen: boolean;
  onHelpOpenChange: (open: boolean) => void;
  onOpenSearch: () => void;
}) {
  const router = useRouter();
  const pendingGRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenSearch();
        return;
      }

      if (event.metaKey || event.ctrlKey || isEditableTarget(event.target)) return;

      const key = event.key.toLowerCase();

      if (event.key === "?" && !helpOpen) {
        event.preventDefault();
        onHelpOpenChange(true);
        return;
      }

      if (key === "/") {
        event.preventDefault();
        onOpenSearch();
        return;
      }

      if (pendingGRef.current !== null) {
        window.clearTimeout(pendingGRef.current);
        pendingGRef.current = null;
        const match = GO_TARGETS.find((t) => t.key === key);
        if (match && (demo || canOpenPage(actor, match.href))) {
          event.preventDefault();
          router.push(match.href);
        }
        return;
      }

      if (key === "g") {
        pendingGRef.current = window.setTimeout(() => {
          pendingGRef.current = null;
        }, 1200);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (pendingGRef.current !== null) {
        window.clearTimeout(pendingGRef.current);
        pendingGRef.current = null;
      }
    };
  }, [actor, demo, helpOpen, onHelpOpenChange, onOpenSearch, router]);

  const allowedGo = GO_TARGETS.filter((t) => demo || canOpenPage(actor, t.href));

  return (
    <Dialog.Root open={helpOpen} onOpenChange={onHelpOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content className="glass-popover fixed top-1/2 left-1/2 z-50 max-h-[calc(100vh-2rem)] w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] p-5 shadow-2xl">
          <div className="mb-4 flex items-start justify-between gap-2 border-b border-[var(--color-border)] pb-3">
            <div>
              <Dialog.Title className="font-display text-base font-semibold text-[var(--color-text-primary)]">
                Keyboard shortcuts
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Works outside text inputs and dialogs.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close keyboard shortcuts"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="space-y-4 text-xs">
            <section className="space-y-2">
              <h3 className="font-semibold text-[var(--color-text-secondary)]">General</h3>
              <ul className="divide-y divide-[var(--color-border)]">
                <li className="flex items-center justify-between py-2">
                  <span>Open universal search</span>
                  <span className="flex items-center gap-1">
                    <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono">Ctrl K</kbd>
                    <span className="text-[var(--color-text-secondary)]">or</span>
                    <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono">/</kbd>
                  </span>
                </li>
                <li className="flex items-center justify-between py-2">
                  <span>Show this help sheet</span>
                  <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono">?</kbd>
                </li>
                <li className="flex items-center justify-between py-2">
                  <span>Close active dialog or drawer</span>
                  <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono">Esc</kbd>
                </li>
              </ul>
            </section>

            {allowedGo.length > 0 ? (
              <section className="space-y-2">
                <h3 className="font-semibold text-[var(--color-text-secondary)]">Navigation (press G, then key)</h3>
                <ul className="divide-y divide-[var(--color-border)]">
                  {allowedGo.map((item) => (
                    <li key={item.href} className="flex items-center justify-between py-2">
                      <span>{item.label}</span>
                      <span className="flex items-center gap-1">
                        <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono">G</kbd>
                        <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 font-mono uppercase">{item.key}</kbd>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
