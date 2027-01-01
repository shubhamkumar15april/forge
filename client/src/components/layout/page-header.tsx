"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { homePage } from "@/lib/access/permissions";
import { isDemoMode } from "@/lib/data/mode";
import { useSession } from "@/lib/auth/session-context";
import { useDemoStore } from "@/demo/demo-store";
import { useScrollEdges } from "@/components/ui/use-scroll-edges";
import { cn } from "@/lib/utils";
import { defaultBackTarget, findAreaForPath, relatedPagesFor } from "./nav-model";
import { SiblingTabs } from "./sibling-tabs";

const EmbeddedScreenContext = React.createContext(false);

/** Renders a screen inside a workspace tab: keeps actions only, without a duplicate page title. */
export function EmbeddedScreen({ children }: { children: React.ReactNode }) {
  return <EmbeddedScreenContext.Provider value={true}>{children}</EmbeddedScreenContext.Provider>;
}

const ACTIONS_CLASS =
  "flex max-w-full flex-wrap items-center gap-2 [&_:is(a,button,select)]:min-h-11 [&_:is(a,button,select)]:rounded-lg [&_:is(a,button,select)]:text-sm sm:[&_:is(a,button,select)]:min-h-10";

const PHONE_ROW_CLASS =
  "scroll-fade max-sm:relative max-sm:-my-1 max-sm:basis-full max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:py-1 scrollbar-none max-sm:[&_.flex-wrap]:flex-nowrap max-sm:[&>*]:shrink-0 max-sm:[&_.accent-button]:order-first";

const BACK_CLASS =
  "inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] shadow-xs transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-text)] sm:h-9 sm:w-9";

function HeaderActions({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollEdges(ref);
  return (
    <div ref={ref} className={`order-3 ${ACTIONS_CLASS} ${PHONE_ROW_CLASS}`}>
      {children}
    </div>
  );
}

const APP_TITLE = "Forge — Business, in Motion";

function useDocumentTitle(name: string | null) {
  useEffect(() => {
    if (!name) return;
    const apply = () => {
      document.title = `${name} | Forge`;
    };
    apply();
    const head = new MutationObserver((changes) => {
      if (changes.some((change) => [...change.addedNodes].some((node) => node.nodeName === "TITLE"))) apply();
    });
    head.observe(document.head, { childList: true });
    return () => {
      head.disconnect();
      document.title = APP_TITLE;
    };
  }, [name]);
}

export function PageHeader({
  title,
  subtitle,
  backHref,
  backLabel,
  onBack,
  actions,
  status,
  hideTabs = false,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  onBack?: () => void;
  actions?: React.ReactNode;
  status?: React.ReactNode;
  /** Used on screens that render their own merged tab row (e.g. Students workspace). */
  hideTabs?: boolean;
}) {
  const embedded = React.useContext(EmbeddedScreenContext);
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const demo = isDemoMode();
  const { user } = useSession();
  const demoStore = useDemoStore();
  const actor = demo ? { role: demoStore.state.activeRole } : user;
  const homeHref = demo ? "/overview" : homePage(user);
  const homeTarget = {
    href: homeHref,
    label: homeHref === "/portal" ? "Portal" : "Studio Desk",
  };
  const relatedId = useId();
  const [moreOpen, setMoreOpen] = useState(false);

  const found = actor?.role === "member" ? null : findAreaForPath(pathname, actor, demo);
  const isTabbedPage = Boolean(found && found.isExactTopPage && found.area.pages.length > 1);
  const headingLabel = isTabbedPage ? found!.area.label : null;
  const related = embedded || !pathname ? [] : relatedPagesFor(pathname, actor, demo);
  useDocumentTitle(embedded || !pathname ? null : title);

  if (embedded) {
    return actions ? <div className={`no-print mb-4 justify-end ${ACTIONS_CLASS}`}>{actions}</div> : null;
  }

  const autoBack = !onBack && !backHref ? defaultBackTarget(pathname, homeTarget) : null;
  const resolvedBackHref = backHref ?? autoBack?.href;
  const resolvedBackLabel = backLabel ?? autoBack?.label ?? "Back";
  const backText = resolvedBackLabel === "Back" ? "Back" : `Back to ${resolvedBackLabel}`;

  const backContent = (
    <>
      <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="sr-only">{backText}</span>
    </>
  );

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (resolvedBackHref) {
      router.push(resolvedBackHref);
      return;
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    }
  };

  return (
    <header className="no-print mb-4 flex flex-wrap items-start gap-x-3 gap-y-2 sm:mb-5 sm:gap-y-3 [--color-text-secondary:var(--color-text-on-canvas)]">
      {onBack || resolvedBackHref ? (
        <nav aria-label="Breadcrumb" className="shrink-0">
          {onBack ? (
            <button type="button" onClick={handleBack} title={backText} className={BACK_CLASS}>
              {backContent}
            </button>
          ) : (
            <Link href={resolvedBackHref!} title={backText} className={BACK_CLASS}>
              {backContent}
            </Link>
          )}
        </nav>
      ) : null}
      <div className="order-1 min-w-0 flex-[1_1_9rem] sm:flex-[1_1_16rem]">
        <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 sm:min-h-9">
          <h1 className="min-w-0 font-display text-xl leading-tight font-semibold tracking-tight wrap-anywhere text-[var(--color-text-primary)] sm:text-2xl">
            {headingLabel ?? title}
            {headingLabel && headingLabel !== title ? <span className="sr-only">: {title}</span> : null}
          </h1>
          {status}
        </div>
        {subtitle ? (
          <p
            className={cn(
              "max-w-3xl text-sm text-[var(--color-text-secondary)] sm:mt-0.5 sm:line-clamp-none",
              related.length > 0 && !moreOpen ? "line-clamp-1" : "",
            )}
          >
            {subtitle}
          </p>
        ) : null}
      </div>
      {related.length > 0 ? (
        <button
          type="button"
          aria-expanded={moreOpen}
          aria-controls={relatedId}
          onClick={() => setMoreOpen((shown) => !shown)}
          className={cn("order-2 shrink-0 sm:hidden", BACK_CLASS)}
        >
          <Ellipsis className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">More about this page</span>
        </button>
      ) : null}
      {related.length > 0 ? (
        <nav
          id={relatedId}
          aria-label="Related pages"
          className={cn(
            "order-3 flex basis-full flex-wrap items-center gap-x-4 text-sm sm:order-2 sm:flex sm:min-h-9 sm:basis-auto sm:pr-2",
            moreOpen ? "" : "max-sm:hidden",
          )}
        >
          <span className="text-[var(--color-text-secondary)]">Related</span>
          {related.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="inline-flex min-h-11 items-center rounded-lg font-medium text-[var(--color-text-primary)] underline decoration-[var(--color-text-primary)]/35 underline-offset-4 transition-colors hover:decoration-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-text-primary)] sm:min-h-8"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      ) : null}
      {actions ? <HeaderActions>{actions}</HeaderActions> : null}
      {!hideTabs ? <SiblingTabs className="order-5 basis-full" /> : null}
    </header>
  );
}
