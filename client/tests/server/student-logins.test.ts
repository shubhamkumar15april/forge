// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const provisionAccount = vi.hoisted(() => vi.fn(async () => "auth-1"));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), provisionAccount, throttle: async () => undefined }));

import { routes } from "@/server/api/registry";
import type { Context } from "@/server/api/context";

/** Answers each query from the first matching rule, and keeps what was run. */
function open(body: object, rules: [RegExp, unknown[]][], params: Record<string, string> = {}, version?: number) {
  const ran: { sql: string; values: unknown[] }[] = [];
  const rows = async (sql: string, values: unknown[] = []) => {
    ran.push({ sql, values });
    return rules.find(([pattern]) => pattern.test(sql))?.[1] ?? [];
  };
  const db = { rows, one: async (sql: string, values?: unknown[]) => (await rows(sql, values))[0], transaction: async <T,>(work: () => Promise<T>) => work() };
  const headers = new Headers({ "content-type": "application/json", ...(version === undefined ? {} : { "if-match": `"${version}"` }) });
  const request = new Request("http://localhost/api/v1/users", { method: "POST", headers, body: JSON.stringify(body) });
  const context = {
    db, request, params, query: new URLSearchParams(), headers: new Headers(), cookie: () => undefined, respond: (value: unknown) => value,
    session: { userId: "u_owner", role: "owner", branchId: "b_1", memberId: null, trainerId: null },
  } as unknown as Context;
  return { context, ran };
}
const run = (method: string, path: string, context: Context) => routes.find((r) => r.method === method && r.path === path)!.handler(context);
const login = { email: "ravi@example.com", displayName: "Ravi Iyer", role: "member", trainerId: null };

beforeEach(() => { process.env.FORGE_APP_SECRET = "a".repeat(43); provisionAccount.mockClear(); });

describe("Student logins", () => {
  it("refuses a student login with no student before creating anything", async () => {
    const { context } = open({ ...login, memberId: null }, []);
    await expect(run("POST", "/users", context)).rejects.toThrow(/which student/);
    expect(provisionAccount).not.toHaveBeenCalled();
  });

  it("links the new login to the student, in the student's own branch only", async () => {
    const { context, ran } = open({ ...login, memberId: "m_2", branchIds: ["b_1", "b_2"] }, [
      [/FROM forge\.branches WHERE id=ANY/, [{ id: "b_1" }, { id: "b_2" }]],
      [/FROM forge\.members/, [{ branchId: "b_2" }]],
    ]);
    // The second branch check sees only the student's branch.
    const original = context.db.rows;
    context.db.rows = (async (sql: string, values?: unknown[]) => /FROM forge\.branches WHERE id=ANY/.test(sql)
      ? (values![0] as string[]).map((id) => ({ id })) : original(sql, values)) as typeof context.db.rows;
    await run("POST", "/users", context);
    expect(ran.find((q) => /INSERT INTO forge\."?users"?/.test(q.sql))?.values).toContain("m_2");
    expect(ran.find((q) => /INSERT INTO forge\.user_branches/.test(q.sql))?.values[1]).toEqual(["b_2"]);
  });

  it("says which login a student already has, before creating a second one", async () => {
    const { context } = open({ ...login, memberId: "m_2" }, [
      [/FROM forge\.members/, [{ branchId: "b_1" }]],
      [/FROM forge\.users WHERE member_id/, [{ email: "ravi.old@example.com" }]],
    ]);
    await expect(run("POST", "/users", context)).rejects.toThrow(/already has a login: ravi\.old@example\.com/);
    expect(provisionAccount).not.toHaveBeenCalled();
  });

  it("links an existing login and signs it out", async () => {
    const { context, ran } = open({ displayName: null, role: null, memberId: "m_2" }, [
      [/FROM forge\.users u/, [{ id: "u_3", displayName: "Old", role: "member", status: "active", version: 4, memberId: null, trainerId: null }]],
      [/SELECT branch_id AS id FROM forge\.user_branches/, [{ id: "b_1" }]],
      [/FROM forge\.members/, [{ branchId: "b_1" }]],
    ], { id: "u_3" }, 4);
    expect(await run("PATCH", "/users/{id}", context)).toMatchObject({ memberId: "m_2", version: 5 });
    expect(ran.find((q) => /UPDATE forge\.sessions/.test(q.sql))?.values).toEqual(["u_3", "student_changed"]);
  });
});
