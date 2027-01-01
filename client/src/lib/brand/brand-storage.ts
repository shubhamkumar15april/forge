import { isDemoMode } from "@/lib/data/mode";

/** localStorage key for the brand copy the header paints from before the server answers. */
export const BRAND_STORAGE_KEY = `forge.brand.v1.${isDemoMode() ? "demo" : "server"}`;

/** The cached brand as stored (not yet normalised), or null. */
export function readStoredBrand(): Record<string, unknown> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BRAND_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Version of the cached brand, so the server can skip sending an unchanged logo. */
export function storedBrandVersion(): number | null {
  const version = readStoredBrand()?.version;
  return typeof version === "number" && Number.isSafeInteger(version) && version > 0 ? version : null;
}
