import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, useSession } from "@/lib/auth/session-context";
import { cacheTtl, DEFAULT_TTL_MS, invalidateAfterWrite, REFERENCE_TTL_MS, SUMMARY_TTL_MS, writeCache, type CacheEntry } from "@/lib/api/get-cache";

function wrapper({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const signedIn = {
  authenticated: true,
  user: { id: "usr_1", displayName: "Owner", role: "owner", permissions: [], sectionAccess: null },
  branchId: "br_1", branchName: "Main Studio", branchTimeZone: "Asia/Kolkata", branchCurrency: "INR",
  csrfToken: "csrf_1", expiresAt: null, mustChangePassword: false,
};

describe("GET cache rules", () => {
  it("keeps reference lists longest, summaries briefly and never the session", () => {
    expect(cacheTtl("/api/v1/plans")).toBe(REFERENCE_TTL_MS);
    expect(cacheTtl("/api/v1/trainers?limit=20")).toBe(REFERENCE_TTL_MS);
    expect(cacheTtl("/api/v1/integrations/biometrics")).toBe(REFERENCE_TTL_MS);
    expect(cacheTtl("/api/v1/integrations/biometrics/mappings?memberId=m_1")).toBe(DEFAULT_TTL_MS);
    expect(cacheTtl("/api/v1/overview")).toBe(SUMMARY_TTL_MS);
    expect(cacheTtl("/api/v1/members?limit=50")).toBe(DEFAULT_TTL_MS);
    expect(cacheTtl("/api/v1/session")).toBe(0);
    expect(cacheTtl("/api/v1/bootstrap?brandVersion=2")).toBe(0);
    expect(cacheTtl("/api/v1/members/m_1/export?format=csv")).toBe(0);
  });

  it("drops short-lived entries on any write and reference lists only for their own area", () => {
    const cache = new Map<string, CacheEntry>();
    for (const path of ["/api/v1/plans", "/api/v1/trainers", "/api/v1/overview", "/api/v1/members?limit=50", "/api/v1/me/preferences"]) {
      writeCache(cache, path, { data: path, etag: null });
    }
    invalidateAfterWrite(cache, "/api/v1/payments");
    expect([...cache.keys()].sort()).toEqual(["/api/v1/me/preferences", "/api/v1/plans", "/api/v1/trainers"]);
    invalidateAfterWrite(cache, "/api/v1/plans/p_1/versions");
    expect([...cache.keys()].sort()).toEqual(["/api/v1/me/preferences", "/api/v1/trainers"]);
    invalidateAfterWrite(cache, "/api/v1/preferences");
    expect([...cache.keys()]).toEqual(["/api/v1/trainers"]);
    invalidateAfterWrite(cache, "/api/v1/auth/switch-branch");
    expect(cache.size).toBe(0);
  });
});

describe("SessionProvider request budget", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads the session, branches, preferences and brand from one startup call", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      calls.push(`${(init?.method ?? "GET").toUpperCase()} ${url.pathname}${url.search}`);
      if (url.pathname === "/api/v1/bootstrap") {
        return json({
          session: signedIn,
          brandingVersion: 4,
          branding: { name: "Nritya", shortName: "Nritya", tagline: "", logoDataUrl: null, palette: [], version: 4 },
          branches: { currentBranchId: "br_1", items: [{ id: "br_1", name: "Main Studio" }] },
          preferences: { branchId: "br_1", userId: "usr_1", hasPersonalOverride: false, branchPreferencesJson: "{}", preferencesJson: "{}" },
          overviewAlerts: { activeMembers: 3, alerts: { billing: false, maintenance: false, leads: false } },
        });
      }
      return json({ type: "unexpected" }, 500);
    }));

    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.authenticated).toBe(true));
    await waitFor(() => expect(result.current.branches).toHaveLength(1));
    expect(result.current.branchTimeZone).toBe("Asia/Kolkata");
    expect(result.current.branchCurrency).toBe("INR");

    const brand = await result.current.apiFetch<{ name: string }>("/api/v1/branding");
    const prefs = await result.current.apiFetch<{ userId: string }>("/api/v1/me/preferences");
    const alerts = await result.current.apiFetch<{ activeMembers: number }>("/api/v1/overview/alerts");
    expect(brand.data.name).toBe("Nritya");
    expect(prefs.data.userId).toBe("usr_1");
    expect(alerts.data.activeMembers).toBe(3);
    expect(calls).toEqual(["GET /api/v1/bootstrap"]);
  });

  it("reuses a reference list until this browser changes it, and never shares the cached object", async () => {
    let planReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname === "/api/v1/bootstrap") {
        return json({ session: signedIn, brandingVersion: 1, branding: null, branches: null, preferences: null, overviewAlerts: null });
      }
      if (url.pathname === "/api/v1/plans" && method === "GET") {
        planReads += 1;
        return json({ items: [{ id: `pl_${planReads}` }] });
      }
      if (url.pathname === "/api/v1/plans" && method === "POST") return json({ id: "pl_new" }, 201);
      if (url.pathname === "/api/v1/branches") return json({ currentBranchId: "br_1", items: [] });
      return json({}, 404);
    }));

    const { result } = renderHook(() => useSession(), { wrapper });
    await waitFor(() => expect(result.current.authenticated).toBe(true));

    const first = await result.current.apiFetch<{ items: { id: string }[] }>("/api/v1/plans");
    first.data.items.push({ id: "mutated" });
    const second = await result.current.apiFetch<{ items: { id: string }[] }>("/api/v1/plans");
    expect(planReads).toBe(1);
    expect(second.data.items).toEqual([{ id: "pl_1" }]);

    await result.current.apiFetch("/api/v1/plans", { method: "POST", body: { name: "New" } });
    const third = await result.current.apiFetch<{ items: { id: string }[] }>("/api/v1/plans");
    expect(planReads).toBe(2);
    expect(third.data.items).toEqual([{ id: "pl_2" }]);

    await result.current.apiFetch("/api/v1/plans", { fresh: true });
    expect(planReads).toBe(3);
  });
});
