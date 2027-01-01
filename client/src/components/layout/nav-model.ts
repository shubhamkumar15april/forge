import { canOpenPage } from "@/lib/access/permissions";
import { DEMO_SERVER_ONLY_PATHS, NAV_SECTIONS, PARENT_ROUTES, RELATED_SETS, type NavArea, type NavPage } from "./nav-config";

export interface NavActor {
  role?: string | null;
  permissions?: readonly string[] | null;
}

export function isPageActive(pathname: string, href: string): boolean {
  if (href === "/members") {
    return pathname === "/members" || (pathname.startsWith("/members/") && !pathname.startsWith("/members/import"));
  }
  if (href === "/billing") {
    return pathname === "/billing" || (pathname.startsWith("/billing/") && !pathname.startsWith("/billing/online"));
  }
  if (href === "/accounts") return pathname === "/accounts";
  if (href === "/classes") return pathname === "/classes" || pathname.startsWith("/classes/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function canSeePage(actor: NavActor | null | undefined, demo: boolean, page: NavPage): boolean {
  if (demo && DEMO_SERVER_ONLY_PATHS.has(page.href)) return false;
  return canOpenPage(actor as Parameters<typeof canOpenPage>[0], page.href, page.roles as string[] | undefined);
}

/** Exact area & allowed pages for a given user/demo context. */
export function allowedPagesInArea(
  area: NavArea,
  actor: NavActor | null | undefined,
  demo: boolean,
): NavPage[] {
  return area.pages.filter((page) => canSeePage(actor, demo, page));
}

export interface VisibleArea {
  area: NavArea;
  heading: string;
  label: string;
  href: string;
  pages: NavPage[];
}

export function visibleAreaFor(
  area: NavArea,
  heading: string,
  actor: NavActor | null | undefined,
  demo: boolean,
): VisibleArea | null {
  const pages = allowedPagesInArea(area, actor, demo);
  if (pages.length === 0) return null;
  return {
    area,
    heading,
    // Single-page areas keep that page's own name and show no tabs.
    label: pages.length === 1 ? pages[0]!.label : area.label,
    href: pages[0]!.href,
    pages,
  };
}

export function allVisibleAreas(actor: NavActor | null | undefined, demo: boolean): VisibleArea[] {
  return NAV_SECTIONS.flatMap((section) =>
    section.areas
      .map((area) => visibleAreaFor(area, section.heading, actor, demo))
      .filter((item): item is VisibleArea => item !== null),
  );
}

export function findAreaForPath(
  pathname: string,
  actor: NavActor | null | undefined,
  demo: boolean,
): { area: VisibleArea; currentPage: NavPage; isExactTopPage: boolean } | null {
  for (const visible of allVisibleAreas(actor, demo)) {
    const exact = visible.pages.find((page) => pathname === page.href);
    if (exact) {
      return { area: visible, currentPage: exact, isExactTopPage: true };
    }
  }
  for (const visible of allVisibleAreas(actor, demo)) {
    const match = visible.pages.find((page) => isPageActive(pathname, page.href));
    if (match) {
      return { area: visible, currentPage: match, isExactTopPage: false };
    }
  }
  return null;
}

export function isAreaActive(pathname: string, area: VisibleArea): boolean {
  return area.pages.some((page) => isPageActive(pathname, page.href));
}

export function isAreaPinned(area: VisibleArea, pinnedHrefs: readonly string[]): boolean {
  return area.pages.some((page) => pinnedHrefs.includes(page.href));
}

export function isAreaHidden(area: VisibleArea, hiddenHrefs: readonly string[]): boolean {
  return area.pages.every((page) => hiddenHrefs.includes(page.href));
}

/**
 * Mirrors v2's `pageTrail()`: detail/workflow pages go back to their parent route, and every other non-home page
 * gets a round Back arrow to the viewer's home page (`/overview` or `/portal`). Only the home page has none.
 */
export function defaultBackTarget(
  pathname: string,
  home?: { href: string; label: string } | null,
): { href: string; label: string } | null {
  if (home && pathname === home.href) return null;
  for (const rule of PARENT_ROUTES) {
    if (pathname.startsWith(rule.prefix) && pathname !== rule.parent) {
      return { href: rule.parent, label: rule.label };
    }
  }
  if (home && pathname !== "/" && pathname !== "/login" && pathname !== "/setup") {
    return home;
  }
  return null;
}

/** Related workflow links across separate modules that the current viewer may open (never duplicates current page). */
export function relatedPagesFor(
  pathname: string,
  actor: NavActor | null | undefined,
  demo: boolean,
): { href: string; label: string }[] {
  const seen = new Set<string>([pathname]);
  const currentArea = findAreaForPath(pathname, actor, demo)?.area;
  const sameAreaHrefs = new Set(currentArea ? currentArea.pages.map((p) => p.href) : []);
  const result: { href: string; label: string }[] = [];
  for (const set of RELATED_SETS) {
    if (!set.pages.some((p) => p.href === pathname)) continue;
    for (const page of set.pages) {
      if (seen.has(page.href) || sameAreaHrefs.has(page.href)) continue;
      if (demo && DEMO_SERVER_ONLY_PATHS.has(page.href)) continue;
      if (!canOpenPage(actor as Parameters<typeof canOpenPage>[0], page.href, page.roles as string[] | undefined)) continue;
      seen.add(page.href);
      result.push({ href: page.href, label: page.label });
    }
  }
  return result;
}
