// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const getClaimsMock = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({ auth: { getClaims: () => getClaimsMock() } })),
}));

import { makeContext, type Context } from "@/server/api/context";
import { routes } from "@/server/api/registry";
import { branch } from "@/server/features/branches";
import { authenticate } from "@/server/features/identity/session";

const SESSION_COOKIE = "a".repeat(43);

function fakeDb(answer: (sql: string, values?: unknown[]) => unknown) {
  const calls: string[] = [];
  const db = {
    calls,
    async one(sql: string, values?: unknown[]) { calls.push(sql); return answer(sql, values); },
    async rows(sql: string, values?: unknown[]) { calls.push(sql); const r = answer(sql, values); return r ? [r] : []; },
    async transaction<T>(run: () => Promise<T>) { return run(); },
    copy() { throw new Error("not used"); },
  };
  return db;
}

function context(path: string, db: ReturnType<typeof fakeDb>, cookie = `forge_session=${SESSION_COOKIE}; forge_auth=jwt`): Context {
  const request = new NextRequest(`http://127.0.0.1:3000/api/v1${path}`, { headers: { cookie } });
  return makeContext(request, db as never, {});
}

const sessionRow = {
  id: "sess_hash", userId: "usr_1", role: "owner", branchId: "br_1", branchName: "Main Studio",
  displayName: "Owner", email: "owner@example.com", mustChangePassword: false, memberId: null, trainerId: null,
  authUserId: "auth_1", authSessionId: "auth_sess_1", expiresAt: new Date("2026-12-16T00:00:00Z"), sectionAccess: null,
  branchTimeZone: "Asia/Kolkata", branchCurrency: "INR", branchDefaultCountryCode: "+91",
  branchFinancialYearStartMonth: 4, branchIsDefault: true, branchVersion: 7,
};

describe("request budget: fewer database round trips per API call", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    getClaimsMock.mockReset();
  });

  it("loads the active branch with the session, so handlers do not query it again", async () => {
    vi.stubEnv("SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "pk_test");
    getClaimsMock.mockResolvedValue({ data: { claims: { sub: "auth_1", session_id: "auth_sess_1" } }, error: null });
    const db = fakeDb(() => ({ ...sessionRow }));
    const ctx = context("/members", db);

    await authenticate(ctx);
    expect(db.calls).toHaveLength(1);
    expect(ctx.session).toMatchObject({ userId: "usr_1", branchId: "br_1", branchName: "Main Studio" });
    expect(ctx.session).not.toHaveProperty("branchTimeZone");
    expect(ctx.branchCache).toEqual({
      id: "br_1", name: "Main Studio", timeZone: "Asia/Kolkata", currency: "INR",
      defaultCountryCode: "+91", financialYearStartMonth: 4, isDefault: true, version: 7,
    });

    const b = await branch(ctx);
    expect(b.currency).toBe("INR");
    expect(db.calls).toHaveLength(1);
  });

  it("always reads a locked branch from the database and drops the cached copy", async () => {
    const db = fakeDb(() => ({ id: "br_1", name: "Renamed", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91", financialYearStartMonth: 4, isDefault: true, version: 8 }));
    const ctx = context("/settings", db);
    ctx.session = { ...sessionRow } as never;
    ctx.branchCache = { id: "br_1", name: "Main Studio", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91", financialYearStartMonth: 4, isDefault: true, version: 7 };

    const locked = await branch(ctx, true);
    expect(locked.name).toBe("Renamed");
    expect(db.calls[0]).toContain("FOR UPDATE");
    expect(ctx.branchCache).toBeUndefined();

    await branch(ctx);
    expect(db.calls).toHaveLength(2);
  });

  it("answers the app shell's startup data with one query after the session check", async () => {
    const route = routes.find((r) => r.method === "GET" && r.path === "/bootstrap");
    expect(route?.access).toBe("public");
    const db = fakeDb(() => ({
      brandVersion: 3,
      branding: null,
      branches: [{ id: "br_1", name: "Main Studio", isCurrent: true }],
      prefs: { workspace_preferences: "{\"density\":\"compact\"}" },
      alerts: { activeMembers: 12, billing: true, maintenance: false, leads: true },
    }));
    const ctx = context("/bootstrap?brandVersion=3", db);
    ctx.session = { ...sessionRow } as never;
    ctx.branchCache = { id: "br_1", name: "Main Studio", timeZone: "Asia/Kolkata", currency: "INR", defaultCountryCode: "+91", financialYearStartMonth: 4, isDefault: true, version: 7 };
    ctx.csrfToken = "csrf";

    const body = await route!.handler(ctx) as Record<string, unknown>;
    expect(db.calls).toHaveLength(1);
    expect(body.session).toMatchObject({ authenticated: true, branchId: "br_1", branchTimeZone: "Asia/Kolkata", branchCurrency: "INR", csrfToken: "csrf" });
    expect(body.brandingVersion).toBe(3);
    expect(body.branding).toBeNull();
    expect(body.branches).toEqual({ currentBranchId: "br_1", items: [{ id: "br_1", name: "Main Studio", isCurrent: true }] });
    expect(body.preferences).toEqual({
      branchId: "br_1", userId: "usr_1", hasPersonalOverride: false,
      branchPreferencesJson: "{\"density\":\"compact\"}", preferencesJson: "{\"density\":\"compact\"}",
    });
    expect(body.overviewAlerts).toEqual({ activeMembers: 12, alerts: { billing: true, maintenance: false, leads: true } });
  });

  it("gives a signed-out visitor only the session and brand", async () => {
    const route = routes.find((r) => r.method === "GET" && r.path === "/bootstrap")!;
    const db = fakeDb((_sql, values) => {
      expect(values?.slice(6)).toEqual([false, false, false]);
      return { brandVersion: 2, branding: { name: "Studio", version: 2 }, branches: null, prefs: null, alerts: null };
    });
    const ctx = context("/bootstrap", db, "");
    const body = await route.handler(ctx) as Record<string, unknown>;
    expect(body).toMatchObject({ session: { authenticated: false }, branding: { name: "Studio" }, branches: null, preferences: null, overviewAlerts: null });
  });
});
