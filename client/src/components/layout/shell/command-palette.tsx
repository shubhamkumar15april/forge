"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useReturnFocus } from "@/components/ui/return-focus";
import { useDemoStore } from "@/demo/demo-store";
import { useSession } from "@/lib/auth/session-context";
import { useBrand } from "@/lib/brand/brand-context";
import { isDemoMode } from "@/lib/data/mode";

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
  const returnFocus = useReturnFocus({ startInField: true });

  const trimmed = query.trim();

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

  const students = demo ? demoStudents : trimmed.length >= 2 ? serverStudents : [];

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

  const closeAndClear = () => {
    onOpenChange(false);
    setQuery("");
    setServerStudents([]);
  };

  const runStudentSearch = () => {
    const q = trimmed;
    closeAndClear();
    if (!q) return;
    router.push(`/members?q=${encodeURIComponent(q)}`);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    if (students[0]) {
      const target = `/members/${students[0].id}`;
      closeAndClear();
      router.push(target);
      return;
    }
    if (filtered[0]) {
      closeAndClear();
      router.push(filtered[0].href);
      return;
    }
    if (canFindStudents) runStudentSearch();
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQuery("");
          setServerStudents([]);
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
            Search destinations across {brand.shortName} or find students by name, phone, or code.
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
              aria-label="Search pages and students"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search students, payments, classes, instructors..."
              className="field min-w-0 flex-1"
            />
            {trimmed && canFindStudents ? (
              <Button type="button" allowOffline onClick={runStudentSearch}>
                Find student
              </Button>
            ) : null}
          </form>

          {canFindStudents && trimmed.length >= 2 && (students.length > 0 || searching) ? (
            <div className="mt-3 border-b border-[var(--color-border)] pb-3">
              <p className="mb-1.5 px-1 text-xs font-medium text-[var(--color-text-secondary)]">
                {searching && students.length === 0 ? "Searching students…" : "Students"}
              </p>
              {students.length > 0 ? (
                <ul className="space-y-1">
                  {students.map((student) => (
                    <li key={student.id}>
                      <Link
                        href={`/members/${student.id}`}
                        onClick={closeAndClear}
                        className="flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={student.displayName} className="h-8 w-8" />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{student.displayName}</span>
                            <span className="block truncate text-xs text-[var(--color-text-secondary)] tabular-nums">
                              {student.memberCode}
                              {student.phone ? ` · ${student.phone}` : ""}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">Profile</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {filtered.length === 0 && students.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[var(--color-border)] px-3 py-5 text-center text-xs text-[var(--color-text-secondary)]">
              {canFindStudents
                ? `No page named "${trimmed}". Press Enter to search students.`
                : `No destinations match "${trimmed}".`}
            </p>
          ) : filtered.length > 0 ? (
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto pr-1">
              {filtered.slice(0, 14).map((item) => (
                <li key={`${item.category}-${item.href}`}>
                  <Link
                    href={item.href}
                    onClick={closeAndClear}
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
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
              ))}
            </ul>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
