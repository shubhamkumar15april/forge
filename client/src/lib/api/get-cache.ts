/**
 * In-memory cache rules for GET responses in the staff app.
 *
 * Why: most screens asked the server again for the same lists (fee plans,
 * instructors, branch summary) every time they opened, and a few asked twice
 * while mounting. Each call is a Worker request, a Postgres connection and a
 * session check, so repeats cost load time and free-tier quota.
 *
 * Rules:
 * - Only successful GETs are kept, only in memory (a reload, logout or branch
 *   switch empties it). Nothing is written to disk, so shared desk PCs keep the
 *   admin portal's no-cache policy.
 * - Reference lists that change rarely live for two minutes and are dropped as
 *   soon as this browser writes to the same area (POST /plans drops /plans...).
 * - Dashboard summaries live 30 seconds; everything else 2 seconds, which only
 *   merges the duplicate calls a page makes while it mounts.
 * - Any successful write drops every short-lived entry, so a list re-read after
 *   saving always shows the change.
 */

export const REFERENCE_TTL_MS = 120_000;
export const SUMMARY_TTL_MS = 30_000;
export const DEFAULT_TTL_MS = 2_000;

const API_PREFIX = "/api/v1/";

/** Areas whose GET responses are reference data, keyed by first path segment. */
const REFERENCE_SEGMENTS = new Set([
  "plans",
  "trainers",
  "dance-styles",
  "dance-levels",
  "batches",
  "branding",
  "branches",
  "me",
]);

/** Exact reference reads outside those areas. */
const REFERENCE_PATHS = new Set(["integrations/biometrics"]);

const SUMMARY_PATHS = new Set(["overview", "overview/alerts"]);

/** Reads that must always reach the server. */
const NEVER_CACHE = new Set(["session", "bootstrap", "health"]);

/** Writes to one area that also change another area's cached reads. */
const ALSO_INVALIDATES: Record<string, string[]> = {
  preferences: ["me"],
};

/** Writes after which nothing cached can be trusted (identity, branch or branch settings changed). */
const CLEAR_ALL_SEGMENTS = new Set(["auth", "settings", "setup"]);

function apiParts(path: string): { route: string; segment: string; hasQuery: boolean } | null {
  if (!path.startsWith(API_PREFIX)) return null;
  const [route = "", query] = path.slice(API_PREFIX.length).split("?");
  return { route, segment: route.split("/")[0] ?? "", hasQuery: query !== undefined && query !== "" };
}

/** How long a GET response for `path` may be reused, in ms. 0 means never. */
export function cacheTtl(path: string): number {
  const parts = apiParts(path);
  if (!parts) return 0;
  if (NEVER_CACHE.has(parts.segment) || parts.route.includes("export")) return 0;
  if (SUMMARY_PATHS.has(parts.route)) return SUMMARY_TTL_MS;
  if (REFERENCE_SEGMENTS.has(parts.segment)) return REFERENCE_TTL_MS;
  if (!parts.hasQuery && REFERENCE_PATHS.has(parts.route)) return REFERENCE_TTL_MS;
  return DEFAULT_TTL_MS;
}

export interface CacheEntry<T = unknown> {
  value: T;
  expiresAt: number;
  ttl: number;
}

/** Drops what a successful write to `writePath` may have changed. */
export function invalidateAfterWrite(cache: Map<string, CacheEntry>, writePath: string): void {
  const parts = apiParts(writePath);
  if (!parts || CLEAR_ALL_SEGMENTS.has(parts.segment)) {
    cache.clear();
    return;
  }
  const areas = new Set([parts.segment, ...(ALSO_INVALIDATES[parts.segment] ?? [])]);
  // Short-lived entries always go; reference lists only when their own area was written.
  for (const [key, entry] of cache) {
    const cached = apiParts(key);
    if (entry.ttl < REFERENCE_TTL_MS || !cached || areas.has(cached.segment)) cache.delete(key);
  }
}

export function readCache<T>(cache: Map<string, CacheEntry>, path: string, now = Date.now()): T | undefined {
  const entry = cache.get(path);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    cache.delete(path);
    return undefined;
  }
  return entry.value as T;
}

export function writeCache(cache: Map<string, CacheEntry>, path: string, value: unknown, now = Date.now()): void {
  const ttl = cacheTtl(path);
  if (ttl <= 0) return;
  cache.set(path, { value, expiresAt: now + ttl, ttl });
}

/** A copy callers may change without touching the cached value. */
export function cloneValue<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}
