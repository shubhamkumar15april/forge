// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), throttle: async () => undefined }));

import { routes } from "@/server/api/registry";
import type { Context } from "@/server/api/context";
import { customRoleAllows, PERMISSION_ROUTES, RESERVED_ROUTES, routePermission, SIGNED_IN_ROUTES } from "@/server/domain/route-permissions";
import { sessionUser } from "@/server/features/identity/session";
import {
  can, canOpenPage, grantablePermissions, homePage, normalizePermissions, PERMISSION_KEYS, rolePermissions, type Permission,
} from "@/lib/access/permissions";

beforeAll(() => { process.env.FORGE_APP_SECRET = "a".repeat(43); });

function open(options: { body?: object; rules?: [RegExp, unknown[]][]; params?: Record<string, string>; version?: number; session?: object }) {
  const ran: { sql: string; values: unknown[] }[] = [];
  const rows = async (sql: string, values: unknown[] = []) => {
    ran.push({ sql, values });
    return options.rules?.find(([pattern]) => pattern.test(sql))?.[1] ?? [];
  };
  const db = { rows, one: async (sql: string, values?: unknown[]) => (await rows(sql, values))[0], transaction: async <T,>(work: () => Promise<T>) => work() };
  const headers = new Headers({ "content-type": "application/json", ...(options.version === undefined ? {} : { "if-match": `"${options.version}"` }) });
  const request = new Request("http://localhost/api/v1/roles", { method: "POST", headers, body: JSON.stringify(options.body ?? {}) });
  const context = {
    db, request, params: options.params ?? {}, query: new URLSearchParams(), headers: new Headers(), cookie: () => undefined, respond: (value: unknown) => value,
    session: { userId: "u_owner", role: "owner", branchId: "b_1", memberId: null, trainerId: null, ...options.session },
  } as unknown as Context;
  return { context, ran };
}
const run = (method: string, path: string, context: Context) => routes.find((r) => r.method === method && r.path === path)!.handler(context);

describe("Which API call needs which permission", () => {
  const listed = [...Object.values(PERMISSION_ROUTES).flat(), ...SIGNED_IN_ROUTES, ...RESERVED_ROUTES];
  const signedInRoutes = routes.filter((route) => route.access !== "public");

  it("lists every route that needs a sign-in exactly once, and no route that does not exist", () => {
    expect([...listed].sort()).toEqual(signedInRoutes.map((route) => `${route.method} ${route.path}`).sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("gives each built-in role the same access through its permission keys as through the route", () => {
    for (const route of signedInRoutes) {
      const key = routePermission(route.method, route.path);
      if (!key || route.access === "session" || route.access === "public") continue;
      const byKey = (["owner", "manager", "reception", "trainer"] as const).filter((role) => rolePermissions(role).includes(key));
      const byRoute = route.access.filter((role) => role !== "member");
      expect({ route: `${route.method} ${route.path}`, roles: byRoute.slice().sort() }).toEqual({ route: `${route.method} ${route.path}`, roles: byKey.sort() });
    }
  });

  it("refuses a custom role anything it was not given, and always the super admin's own actions", () => {
    expect(customRoleAllows(["billing.view"], "GET", "/invoices")).toBe(true);
    expect(customRoleAllows(["billing.view"], "POST", "/payments")).toBe(false);
    expect(customRoleAllows([], "GET", "/announcements")).toBe(true);
    for (const route of RESERVED_ROUTES) {
      const [method, path] = route.split(" ") as [string, string];
      expect(customRoleAllows(PERMISSION_KEYS, method, path)).toBe(false);
    }
    expect(customRoleAllows(PERMISSION_KEYS, "GET", "/not-a-route")).toBe(false);
  });
});

describe("Permission lists", () => {
  it("adds what an action needs and drops unknown keys", () => {
    expect(normalizePermissions(["billing.collect", "nonsense"], "reception").sort())
      .toEqual(["billing.collect", "billing.view", "instructors.view", "students.view"]);
  });

  it("never lets an instructor-based role reach more than an instructor does", () => {
    expect(grantablePermissions("trainer")).toEqual(rolePermissions("trainer"));
    expect(normalizePermissions(["billing.refund", "practice.manage"], "trainer")).not.toContain("billing.refund");
  });

  it("answers from the custom list, not the built-in role behind it", () => {
    const clerk = { role: "manager", permissions: ["billing.view"] };
    expect(can(clerk, "billing.view")).toBe(true);
    expect(can(clerk, "expenses.manage")).toBe(false);
    expect(can({ role: "manager", permissions: null }, "expenses.manage")).toBe(true);
    expect(can({ role: "owner", permissions: null }, "audit.view" satisfies Permission)).toBe(true);
    expect(can({ role: "member" }, "students.view")).toBe(false);
  });

  it("opens only pages the role covers, and starts on one of them", () => {
    const clerk = { role: "manager", permissions: ["billing.view", "expenses.manage"] };
    expect(canOpenPage(clerk, "/billing", ["owner"])).toBe(true);
    expect(canOpenPage(clerk, "/members")).toBe(false);
    expect(canOpenPage(clerk, "/portal", ["trainer", "member"])).toBe(false);
    expect(canOpenPage({ role: "manager", permissions: PERMISSION_KEYS }, "/accounts/roles", ["owner"])).toBe(false);
    expect(homePage(clerk)).toBe("/billing");
    expect(homePage({ role: "reception", permissions: null })).toBe("/overview");
    expect(homePage({ role: "trainer", permissions: ["students.view"] })).toBe("/portal");
  });

  it("tells the browser about a custom role only when there is one", () => {
    expect(sessionUser("u", "Asha", "manager", ["billing"])).toMatchObject({ permissions: null, roleName: null, sectionAccess: ["billing"] });
    expect(sessionUser("u", "Asha", "manager", ["billing"], { permissions: ["billing.view"], staffRoleName: "Accountant" }))
      .toMatchObject({ permissions: ["billing.view"], roleName: "Accountant", sectionAccess: null });
  });
});

describe("Managing roles", () => {
  const input = { name: "Accountant", description: null, baseRole: "manager", permissions: ["billing.collect"] };

  it("creates a role with the needed permissions filled in", async () => {
    const { context, ran } = open({ body: input });
    expect(await run("POST", "/roles", context)).toMatchObject({ name: "Accountant", version: 1 });
    const saved = ran.find((q) => /INSERT INTO forge\."?staff_roles/.test(q.sql))!;
    expect(saved.values).toContainEqual(["students.view", "billing.view", "billing.collect", "instructors.view"]);
  });

  it("refuses unknown permissions, empty roles and built-in names", async () => {
    await expect(run("POST", "/roles", open({ body: { ...input, permissions: ["root"] } }).context)).rejects.toThrow(/not recognised/);
    await expect(run("POST", "/roles", open({ body: { ...input, permissions: [] } }).context)).rejects.toThrow(/at least one/);
    await expect(run("POST", "/roles", open({ body: { ...input, name: "Super Admin" } }).context)).rejects.toThrow(/built-in/);
  });

  it("keeps a role that people still have", async () => {
    const role = { id: "role_1", name: "Accountant", description: null, baseRole: "manager", permissions: ["billing.view"], version: 2 };
    const { context, ran } = open({ params: { id: "role_1" }, version: 2, rules: [[/FROM forge\.staff_roles r WHERE r\.id/, [role]], [/FROM forge\.user_branches WHERE staff_role_id/, [{}]]] });
    await expect(run("DELETE", "/roles/{id}", context)).rejects.toThrow(/still have this role/);
    expect(ran.some((q) => /DELETE FROM/.test(q.sql))).toBe(false);
  });

  it("does not give an office role to an instructor login", async () => {
    const { context } = open({
      body: { assignments: [{ branchId: "b_1", staffRoleId: "role_1" }] }, params: { id: "u_3" }, version: 1,
      rules: [[/FROM forge\.users WHERE/, [{ id: "u_3", role: "trainer", version: 1 }]], [/FROM forge\.user_branches WHERE/, [{ branch_id: "b_1" }]],
        [/FROM forge\.staff_roles/, [{ id: "role_1", name: "Accountant", baseRole: "manager" }]]],
    });
    await expect(run("PUT", "/users/{id}/roles", context)).rejects.toThrow(/based on Instructor/);
  });
});

describe("Staff logins under a custom role", () => {
  const holder = { userId: "u_9", role: "manager", permissions: ["staff.manage"] };
  const target = (role: string) => [/FROM forge\.users u/, [{ id: "u_3", displayName: "T", role, status: "active", version: 1, memberId: null, trainerId: null }]] as [RegExp, unknown[]];

  it("cannot take over a login that can do more", async () => {
    await expect(run("POST", "/users/{id}/reset-password", open({ session: holder, params: { id: "u_3" }, rules: [target("reception")] }).context))
      .rejects.toThrow(/can do more than you can/);
    await expect(run("POST", "/users/{id}/reset-password", open({ session: holder, params: { id: "u_3" }, rules: [target("manager")] }).context))
      .rejects.toThrow(/Only Super admins/);
  });

  it("cannot take over someone else's custom role", async () => {
    const { context } = open({
      session: { ...holder, permissions: PERMISSION_KEYS }, params: { id: "u_3" },
      rules: [target("reception"), [/staff_role_id IS NOT NULL/, [{}]]],
    });
    await expect(run("POST", "/users/{id}/reset-password", context)).rejects.toThrow(/custom role/);
  });
});
