"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isDemoMode } from "@/lib/data/mode";
import { useSession } from "@/lib/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { useScrollEdges } from "@/components/ui/use-scroll-edges";
import { cn } from "@/lib/utils";
import { findAreaForPath } from "./nav-model";

/**
 * Second-level navigation under PageHeader: shows sibling pages sharing the current sidebar area.
 * Hidden automatically if the caller can open only one page in the area, or on detail pages.
 */
export function SiblingTabs({ className }: { className?: string }) {
  const pathname = usePathname() ?? "";
  const demo = isDemoMode();
  const { user } = useSession();
  const demoStore = useDemoStore();
  const scrollerRef = useRef<HTMLDivElement>(null);
  useScrollEdges(scrollerRef);

  const actor = demo ? { role: demoStore.state.activeRole } : user;
  // Students (role member) keep a plain flat menu without area tabs.
  const found = actor?.role === "member" ? null : findAreaForPath(pathname, actor, demo);
  const showTabs = Boolean(found && found.isExactTopPage && found.area.pages.length > 1);

  useEffect(() => {
    if (!showTabs) return;
    const current = scrollerRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [pathname, showTabs]);

  if (!showTabs || !found) return null;

  return (
    <nav aria-label={`${found.area.label} sections`} className={cn("min-w-0", className)}>
      <div
        ref={scrollerRef}
        className="tab-bar scroll-fade scrollbar-none flex-nowrap overflow-x-auto"
      >
        {found.area.pages.map((page) => {
          const active = pathname === page.href;
          return (
            <Link
              key={page.href}
              href={page.href}
              aria-current={active ? "page" : undefined}
              className="tab-link shrink-0"
            >
              {page.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
