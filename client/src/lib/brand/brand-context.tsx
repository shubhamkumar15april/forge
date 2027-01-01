"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { BRAND_STORAGE_KEY, readStoredBrand } from "@/lib/brand/brand-storage";

/**
 * The academy's brand: name, tagline, logo and the colours picked from the logo.
 *
 * It is one record for the whole academy (all branches). Only the owner (super
 * admin) can change it. The browser keeps a copy in localStorage so the header and
 * login page paint the right name and logo instantly and offline. On each app load
 * the startup request (`/bootstrap`) tells the server which version is cached, and
 * the logo is only sent again when it changed.
 */
export interface Brand {
  name: string;
  shortName: string;
  tagline: string;
  logoDataUrl: string | null;
  palette: string[];
  version: number;
}

export const DEFAULT_BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Forge";

export const DEFAULT_BRAND: Brand = {
  name: DEFAULT_BRAND_NAME,
  shortName: DEFAULT_BRAND_NAME.slice(0, 24),
  tagline: "Dance, in motion",
  logoDataUrl: null,
  palette: [],
  version: 0,
};

export type BrandUpdate = Partial<Pick<Brand, "name" | "shortName" | "tagline" | "logoDataUrl" | "palette">>;

interface BrandContextValue {
  brand: Brand;
  loaded: boolean;
  updateBrand: (update: BrandUpdate) => Promise<Brand>;
}

const STORAGE_KEY = BRAND_STORAGE_KEY;
const HEX = /^#[0-9A-F]{6}$/;

export function normalizeBrand(raw: unknown): Brand {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<Brand>;
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 60) : DEFAULT_BRAND.name;
  return {
    name,
    shortName: typeof value.shortName === "string" && value.shortName.trim() ? value.shortName.trim().slice(0, 24) : name.slice(0, 24),
    tagline: typeof value.tagline === "string" ? value.tagline.slice(0, 80) : DEFAULT_BRAND.tagline,
    logoDataUrl: typeof value.logoDataUrl === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(value.logoDataUrl) ? value.logoDataUrl : null,
    palette: Array.isArray(value.palette)
      ? value.palette.filter((c): c is string => typeof c === "string" && HEX.test(c.toUpperCase())).map((c) => c.toUpperCase()).slice(0, 3)
      : [],
    version: typeof value.version === "number" && Number.isSafeInteger(value.version) ? value.version : 0,
  };
}

function readCached(): Brand | null {
  const stored = readStoredBrand();
  return stored ? normalizeBrand(stored) : null;
}

function writeCached(brand: Brand) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(brand));
  } catch {
    // Storage full or blocked: the brand still works for this visit.
  }
}

const BrandContext = createContext<BrandContextValue | null>(null);

export function BrandProvider({ children }: { children: React.ReactNode }) {
  const { apiFetch } = useSession();
  const demo = isDemoMode();
  const [brand, setBrand] = useState<Brand>(DEFAULT_BRAND);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const cached = readCached();
    // Paint from the cached copy first; it is replaced by the server copy below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (cached) setBrand(cached);
    if (demo) {
      setLoaded(true);
      return;
    }
    let active = true;
    void apiFetch<Brand>("/api/v1/branding")
      .then(({ data }) => {
        if (!active) return;
        const next = normalizeBrand(data);
        setBrand(next);
        writeCached(next);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, demo]);

  useEffect(() => {
    // Page titles are written as "Page | Forge" at build time; swap in the brand
    // name whenever Next.js updates the title on navigation.
    if (typeof document === "undefined" || brand.name === "Forge") return;
    const rename = () => {
      if (document.title.includes("Forge")) document.title = document.title.replaceAll("Forge", brand.name);
    };
    rename();
    const observer = new MutationObserver(rename);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [brand.name]);

  const updateBrand = useCallback(async (update: BrandUpdate) => {
    if (demo) {
      const next = normalizeBrand({ ...brand, ...update, version: brand.version + 1 });
      setBrand(next);
      writeCached(next);
      return next;
    }
    const { data } = await apiFetch<Brand>("/api/v1/branding", { method: "PUT", body: update, ifMatch: brand.version });
    const next = normalizeBrand(data);
    setBrand(next);
    writeCached(next);
    return next;
  }, [apiFetch, brand, demo]);

  const value = useMemo(() => ({ brand, loaded, updateBrand }), [brand, loaded, updateBrand]);
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

const fallback: BrandContextValue = {
  brand: DEFAULT_BRAND,
  loaded: false,
  updateBrand: async () => {
    throw new Error("BrandProvider is missing.");
  },
};

export function useBrand(): BrandContextValue {
  return useContext(BrandContext) ?? fallback;
}
