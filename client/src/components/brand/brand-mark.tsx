"use client";

import { useBrand } from "@/lib/brand/brand-context";
import { cn } from "@/lib/utils";

/** The academy logo, or its initial on an accent tile when no logo is uploaded. */
export function BrandLogo({ className }: { className?: string }) {
  const { brand } = useBrand();
  if (brand.logoDataUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- small data URL, no optimisation needed
      <img src={brand.logoDataUrl} alt="" aria-hidden="true" className={cn("size-8 shrink-0 rounded-lg object-contain", className)} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "font-display grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent-soft)] text-base font-extrabold text-[var(--color-accent-text)]",
        className,
      )}
    >
      {brand.shortName.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Logo plus academy name, used in the sidebar, mobile header and menus. */
export function BrandMark({ className, nameClassName, showLogo = true }: { className?: string; nameClassName?: string; showLogo?: boolean }) {
  const { brand } = useBrand();
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      {showLogo ? <BrandLogo /> : null}
      <span className={cn("font-display line-clamp-2 leading-tight font-extrabold tracking-tight [overflow-wrap:anywhere]", nameClassName)} data-testid="brand-name">
        {brand.shortName}
      </span>
    </span>
  );
}
