"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Clock, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useReturnFocus } from "@/components/ui/return-focus";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/lib/auth/session-context";
import { useBrand } from "@/lib/brand/brand-context";
import { isDemoMode } from "@/lib/data/mode";
import { cn } from "@/lib/utils";

export interface CommandDestination {
  label: string;
  category: string;
  href: string;
}

interface StudentMatch {
  id: string;
  displayName: string;
  memberCode: string;
  phone: string | null;
}

interface PaletteItem {
  id: string;
  href: string;
  kind: "student" | "recent" | "destination";
  label: string;
  category?: string;
  student?: StudentMatch;
}

const RECENT_KEY = "forge.palette.recent";
const MAX_RECENT = 5;

function readRecentHrefs(): string[] {
  try {
    const raw = window.sessionStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function recordRecentHref(href: string) {
  try {
    const prev = readRecentHrefs().filter((item) => item !== href);
    window.sessionStorage.setItem(RECENT_KEY, JSON.stringify([href, ...prev].slice(0, MAX_RECENT)));
  } catch {
    // Ignore storage failures in restricted browsers.
  }
}

export function CommandPalette({
  open,
  onOpenChange,
  destinations,
  canFindStudents,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destinations: readonly CommandDestination[];
  canFindStudents: boolean;
}) {
  const router = useRouter();
  const { brand } = useBrand();
  const demo = isDemoMode();
  const { state: demoState } = useDemoStore();
  const { authenticated, apiFetch } = useSession();
  const [query, setQuery] = useState("");
  const [serverStudents, setServerStudents] = useState<StudentMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxId = useId();
  const returnFocus = useReturnFocus({ startInField: true });

  const trimmed = query.trim();

  const recentHrefs = useMemo(() => {
    if (!open || typeof window === "undefined") return [];
    return readRecentHrefs();
  }, [open]);

  const demoStudents = useMemo<StudentMatch[]>(() => {
    if (!demo || !canFindStudents || trimmed.length < 2) return [];
    const q = trimmed.toLowerCase();
    return demoState.members
      .filter((m) => m.status !== "anonymized")
      .filter((m) => `${m.firstName} ${m.lastName} ${m.memberCode} ${m.phone ?? ""}`.toLowerCase().includes(q))
      .slice(0, 5)
      .map((m) => ({
        id: m.id,
        displayName: `${m.firstName} ${m.lastName}`.trim(),
        memberCode: m.memberCode,
        phone: m.phone,
      }));
  }, [canFindStudents, demo, demoState.members, trimmed]);

  useEffect(() => {
    if (demo || !open || !authenticated || !canFindStudents || trimmed.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void apiFetch<{ items: { id: string; displayName: string; memberCode: string; phone: string | null }[] }>(
        `/api/v1/members?q=${encodeURIComponent(trimmed)}&limit=5`,
      )
        .then(({ data }) => {
          if (active) setServerStudents(data.items);
        })
        .catch(() => {
          if (active) setServerStudents([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [apiFetch, authenticated, canFindStudents, demo, open, trimmed]);

  const students = useMemo(
    () => (demo ? demoStudents : trimmed.length >= 2 ? serverStudents : []),
    [demo, demoStudents, serverStudents, trimmed.length],
  );

  const filtered = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return destinations;
    return destinations.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.href.toLowerCase().includes(q),
    );
  }, [destinations, trimmed]);

  const recentDestinations = useMemo(() => {
    if (trimmed) return [];
    const byHref = new Map(destinations.map((d) => [d.href, d]));
    return recentHrefs.map((href) => byHref.get(href)).filter((d): d is CommandDestination => Boolean(d));
  }, [destinations, recentHrefs, trimmed]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    if (canFindStudents && trimmed.length >= 2) {
      for (const student of students) {
        items.push({
          id: `${listboxId}-student-${student.id}`,
          href: `/members/${student.id}`,
          kind: "student",
          label: student.displayName,
          student,
        });
      }
    }
    const recentSet = new Set(recentDestinations.map((r) => r.href));
    for (const item of recentDestinations) {
      items.push({
        id: `${listboxId}-recent-${item.href}`,
        href: item.href,
        kind: "recent",
        label: item.label,
        category: item.category,
      });
    }
    for (const item of filtered.slice(0, 14)) {
      if (!trimmed && recentSet.has(item.href)) continue;
      items.push({
        id: `${listboxId}-dest-${item.category}-${item.href}`,
        href: item.href,
        kind: "destination",
        label: item.label,
        category: item.category,
      });
    }
    return items;
  }, [canFindStudents, filtered, listboxId, recentDestinations, students, trimmed]);

  const clampedIndex = flatItems.length > 0 ? Math.min(activeIndex, flatItems.length - 1) : -1;
  const activeOption = clampedIndex >= 0 ? flatItems[clampedIndex] : undefined;

  useEffect(() => {
    if (!open || !activeOption) return;
    document.getElementById(activeOption.id)?.scrollIntoView({ block: "nearest" });
  }, [activeOption, open]);

  const closeAndClear = () => {
    onOpenChange(false);
    setQuery("");
    setServerStudents([]);
    setActiveIndex(0);
  };

  const navigateTo = (href: string, record = true) => {
    if (record) recordRecentHref(href);
    closeAndClear();
    router.push(href);
  };

  const runStudentSearch = () => {
    const q = trimmed;
    closeAndClear();
    if (!q) return;
    router.push(`/members?q=${encodeURIComponent(q)}`);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeOption) {
      navigateTo(activeOption.href, activeOption.kind !== "student");
      return;
    }
    if (trimmed && canFindStudents) runStudentSearch();
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatItems.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(flatItems.length - 1);
    }
  };

  const studentItems = flatItems.filter((item) => item.kind === "student");
  const recentItems = flatItems.filter((item) => item.kind === "recent");
  const destItems = flatItems.filter((item) => item.kind === "destination");
  let runningIdx = 0;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQuery("");
          setServerStudents([]);
          setActiveIndex(0);
        }
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]/60 backdrop-blur-xs" />
        <Dialog.Content
          {...returnFocus}
          className="glass-popover fixed top-12 left-1/2 z-50 max-h-[calc(100vh-4rem)] w-[92vw] max-w-xl -translate-x-1/2 overflow-y-auto rounded-2xl border border-[var(--color-border)] p-4 shadow-2xl sm:top-20"
        >
          <Dialog.Description className="sr-only">
            Search destinations across {brand.shortName} or find students by name, phone, or code. Use up and down arrows to choose a result.
          </Dialog.Description>
          <div className="mb-3 flex items-center justify-between gap-2">
            <Dialog.Title className="font-display text-sm font-semibold text-[var(--color-text-primary)]">
              Search
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close search"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={flatItems.length > 0}
              aria-controls={listboxId}
              aria-activedescendant={activeOption?.id}
              aria-label="Search pages and students"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={onInputKeyDown}
              placeholder="Search students, payments, classes, instructors..."
              className="field min-w-0 flex-1"
            />
            {trimmed && canFindStudents ? (
              <Button type="button" allowOffline onClick={runStudentSearch}>
                Find student
              </Button>
            ) : null}
          </form>

          <div id={listboxId} role="listbox" aria-label="Search results" className="mt-3 max-h-80 space-y-3 overflow-y-auto pr-1">
            {canFindStudents && trimmed.length >= 2 && (studentItems.length > 0 || searching) ? (
              <div className="border-b border-[var(--color-border)] pb-3">
                <p className="mb-1.5 px-1 text-xs font-medium text-[var(--color-text-secondary)]">
                  {searching && studentItems.length === 0 ? "Searching students…" : "Students"}
                </p>
                {studentItems.length > 0 ? (
                  <ul className="space-y-1">
                    {studentItems.map((item) => {
                      const idx = runningIdx++;
                      const selected = idx === clampedIndex;
                      const student = item.student!;
                      return (
                        <li key={item.id} role="none">
                          <Link
                            id={item.id}
                            role="option"
                            aria-selected={selected}
                            href={item.href}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => closeAndClear()}
                            className={cn(
                              "flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-sm text-[var(--color-text-primary)]",
                              selected ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]" : "hover:bg-[var(--color-bg-subtle)]",
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <Avatar name={student.displayName} className="h-8 w-8" />
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-[var(--color-text-primary)]">{student.displayName}</span>
                                <span className="block truncate text-xs text-[var(--color-text-secondary)] tabular-nums">
                                  {student.memberCode}
                                  {student.phone ? ` · ${student.phone}` : ""}
                                </span>
                              </span>
                            </span>
                            <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">Profile</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {recentItems.length > 0 ? (
              <div className="border-b border-[var(--color-border)] pb-3">
                <p className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-medium text-[var(--color-text-secondary)]">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Recent</span>
                </p>
                <ul className="space-y-1">
                  {recentItems.map((item) => {
                    const idx = runningIdx++;
                    const selected = idx === clampedIndex;
                    return (
                      <li key={item.id} role="none">
                        <Link
                          id={item.id}
                          role="option"
                          aria-selected={selected}
                          href={item.href}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            recordRecentHref(item.href);
                            closeAndClear();
                          }}
                          className={cn(
                            "flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm text-[var(--color-text-primary)]",
                            selected ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]" : "hover:bg-[var(--color-bg-subtle)]",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span className="shrink-0 rounded-md bg-[var(--color-bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
                              {item.category}
                            </span>
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">Open</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {flatItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--color-border)] px-3 py-5 text-center text-xs text-[var(--color-text-secondary)]">
                {canFindStudents
                  ? `No page named "${trimmed}". Press Enter to search students.`
                  : `No destinations match "${trimmed}".`}
              </p>
            ) : destItems.length > 0 ? (
              <ul className="space-y-1">
                {destItems.map((item) => {
                  const idx = runningIdx++;
                  const selected = idx === clampedIndex;
                  return (
                    <li key={item.id} role="none">
                      <Link
                        id={item.id}
                        role="option"
                        aria-selected={selected}
                        href={item.href}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          recordRecentHref(item.href);
                          closeAndClear();
                        }}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm text-[var(--color-text-primary)]",
                          selected ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]" : "hover:bg-[var(--color-bg-subtle)]",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0 rounded-md bg-[var(--color-bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
                            {item.category}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">Open</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <div className="mt-3 hidden items-center justify-between border-t border-[var(--color-border)] pt-2.5 text-xs text-[var(--color-text-secondary)] sm:flex">
            <span className="flex items-center gap-3">
              <span><kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1 py-0.5 font-mono">↑↓</kbd> Move</span>
              <span><kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1 py-0.5 font-mono">Enter</kbd> Open</span>
              <span><kbd className="rounded border border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-1 py-0.5 font-mono">Esc</kbd> Close</span>
            </span>
            <span>{flatItems.length} shown</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
