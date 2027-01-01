// @vitest-environment node
/**
 * The joining form, instructor numbers, several instructors on a batch and deleting a student,
 * against a real Postgres with every migration applied, as the restricted runtime role. Runs when
 * FORGE_TEST_DATABASE_URL is set (an empty throwaway database), otherwise it is skipped.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const provisioned = vi.hoisted(() => [] as string[]);
vi.mock("@/server/features/identity/credentials", async (original) => ({
  ...await original<object>(),
  throttle: async () => 1,
  provisionAccount: async (_context: unknown, email: string) => {
    const uid = crypto.randomUUID();
    const c = new (await import("pg")).Client({ connectionString: process.env.FORGE_TEST_DATABASE_URL!.replace("forge_runtime@", "postgres@") });
    await c.connect();
    try { await c.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [uid, email]); } finally { await c.end(); }
    provisioned.push(email);
    return uid;
  },
}));
vi.mock("@/server/platform/supabase-auth", async (original) => ({
  ...await original<object>(),
  authAdmin: () => ({ deleteUser: async () => ({ data: {}, error: null }) }),
}));
vi.mock("@/server/platform/chat-rooms", async (original) => ({
  ...await original<object>(), chatAvailable: () => false, removeFromRoom: async () => undefined, refreshRooms: async () => undefined,
}));

import { makeContext, type Context } from "@/server/api/context";
import { withDatabase } from "@/server/platform/postgres";
import { gymDay } from "@/server/domain/dates";
import type { Session } from "@/server/domain/access";

const url = process.env.FORGE_TEST_DATABASE_URL;
const run = randomUUID().slice(0, 6);
const B = `b_${run}`;
const today = gymDay("Asia/Kolkata");
const owner: Session = {
  id: "s", userId: `u_owner_${run}`, role: "owner", branchId: B, branchName: "Main", displayName: "Asha", email: "x@example.com",
  expiresAt: new Date(Date.now() + 1e6), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "",
};

async function call<T = Record<string, never>>(method: string, path: string, options: { body?: object; params?: Record<string, string>; as?: Session; version?: number; key?: string } = {}): Promise<T> {
  const { routes } = await import("@/server/api/registry");
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return withDatabase(async (db) => {
    const request = new NextRequest(`http://localhost/api/v1${path}`, {
      method, headers: { "content-type": "application/json", "idempotency-key": options.key ?? randomUUID(), "if-match": `"${options.version ?? 1}"` },
      ...(method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify(options.body ?? {}) }),
    });
    const context = makeContext(request, db, options.params ?? {}) as Context;
    context.session = options.as ?? owner;
    const result = await route.handler(context);
    return (result instanceof Response ? await result.json() : result) as T;
  });
}
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));

let phone = 9200000000;
const person = (extra: object = {}) => ({
  firstName: "Meera", lastName: "Nair", phone: String(++phone), email: `s${phone}-${run}@example.com`, notes: "Hard of hearing", legacyReference: null,
  gender: "female", maritalStatus: "unmarried", dateOfBirth: "2012-04-05", address: "12 Lake Road",
  emergencyContact: "9811111111", emergencyRelation: "Mother", ...extra,
});
interface Enrolled {
  member: { id: string; memberCode: string; version: number };
  membership: { id: string };
  invoice: { id: string; totalMinor: number };
}
let planVersionId: string;
let styleId: string;
let batchId: string;
const instructors: string[] = [];
const enrol = (extra: object = {}, request: object = {}) => call<Enrolled>("POST", "/enrollments", {
  body: { memberId: null, member: person(extra), planVersionId, startDate: today, trainerId: instructors[0], createLogin: true, ...request },
});

describe.skipIf(!url)("Students, instructors and batches on a real database", () => {
  beforeAll(async () => {
    process.env.FORGE_DATABASE_URL = url;
    process.env.FORGE_APP_SECRET = "a".repeat(43);
    await sql("INSERT INTO forge.branches VALUES ($1,'B Elite','Asia/Kolkata','INR','+91',4,false,1,now())", [B]);
    await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,'Asha','owner','active',false,0,'x',1,now())",
      [owner.userId, `owner${run}@example.com`]);
    for (const name of ["Anil", "Bela"]) {
      instructors.push((await call<{ id: string }>("POST", "/trainers", { body: { name, phone: `98000000${instructors.length}${instructors.length}` } })).id);
    }
    styleId = (await call<{ id: string }>("POST", "/dance-styles", { body: { name: "Kathak" } })).id;
    const plan = await call<{ id: string }>("POST", "/plans", { body: { name: "Monthly", description: "", durationDays: 30, priceMinor: 100_000, freezeAllowed: false, maxFreezeDays: 0 } });
    planVersionId = (await sql<{ id: string }>("SELECT id FROM forge.plan_versions WHERE plan_id=$1", [plan.id]))[0]!.id;
    batchId = (await call<{ id: string }>("POST", "/batches", {
      body: { name: "Kathak Juniors", styleId, weekdays: [1, 2, 3, 4, 5], startTime: "17:00", durationMinutes: 60, capacity: 20, startsOn: today, instructorIds: instructors },
    })).id;
  });

  it("does not give two instructors of one branch the same mobile number, however it is written", async () => {
    await expect(call("POST", "/trainers", { body: { name: "Chetan", phone: "+91 98000 00000" } })).rejects.toMatchObject({ status: 409, code: "duplicate-phone" });
    const other = `b2_${run}`;
    await sql("INSERT INTO forge.branches VALUES ($1,'B Elite','Asia/Kolkata','INR','+91',4,false,1,now())", [other]);
    await expect(call("POST", "/trainers", { body: { name: "Chetan", phone: "9800000000" }, as: { ...owner, branchId: other } })).resolves.toMatchObject({ id: expect.any(String) });
  });

  it("keeps every instructor of a batch", async () => {
    const list = await call<{ items: { id: string; instructorIds: string[]; instructorName: string }[] }>("GET", "/batches");
    const items = Array.isArray(list) ? list : list.items;
    const batch = items.find((b) => b.id === batchId)!;
    expect(batch.instructorIds).toEqual(instructors);
    expect(batch.instructorName).toBe("Anil, Bela");
  });

  it("saves the whole joining form, bills the discounted fee and admission, and joins the batch", async () => {
    const result = await enrol({ expiresOn: "2099-01-01", discountMinor: 10_000, discountTimes: 1 }, { batchId, admissionFeeMinor: 50_000 });
    expect(result.member.memberCode).toMatch(/^BE\d*-\d{4,}$/);
    expect(result.invoice.totalMinor).toBe(140_000);
    const saved = await call<Record<string, unknown>>("GET", "/members/{id}", { params: { id: result.member.id } });
    expect(saved).toMatchObject({
      gender: "female", maritalStatus: "unmarried", dateOfBirth: "2012-04-05", address: "12 Lake Road", emergencyContact: "9811111111",
      emergencyRelation: "Mother", expiresOn: "2099-01-01", discountMinor: 10_000, discountLeft: 0,
    });
    expect(await sql("SELECT 1 FROM forge.batch_members WHERE member_id=$1 AND batch_id=$2 AND left_on IS NULL", [result.member.id, batchId])).toHaveLength(1);
    expect(provisioned.at(-1)).toContain(run);
    // Searching by the new ID finds them.
    expect(await sql("SELECT 1 FROM forge.members WHERE id=$1 AND search_text ILIKE $2", [result.member.id, `%${result.member.memberCode}%`])).toHaveLength(1);
    const renewed = await call<Enrolled>("POST", "/memberships/{id}/renew", { params: { id: result.membership.id }, body: { planVersionId, startDate: null } });
    // The one-time discount is used up.
    expect(renewed.invoice.totalMinor).toBe(100_000);
  });

  it("keeps an every-time discount on later invoices", async () => {
    const result = await enrol({ discountMinor: 25_000 }, {});
    const renewed = await call<Enrolled>("POST", "/memberships/{id}/renew", { params: { id: result.membership.id }, body: { planVersionId, startDate: null } });
    expect([result.invoice.totalMinor, renewed.invoice.totalMinor]).toEqual([75_000, 75_000]);
  });

  it("deletes a billed student in one step: details go, money records stay, the invoice is cancelled", async () => {
    const result = await enrol({}, { batchId });
    const id = result.member.id;
    const version = (await sql<{ version: number }>("SELECT version FROM forge.members WHERE id=$1", [id]))[0]!.version;
    await expect(call("DELETE", "/members/{id}", { params: { id }, version })).resolves.toMatchObject({ deleted: true });
    expect((await sql("SELECT first_name,last_name,phone,email,address,gender,status FROM forge.members WHERE id=$1", [id]))[0])
      .toEqual({ first_name: "Deleted", last_name: "Student", phone: null, email: null, address: null, gender: null, status: "anonymized" });
    expect(await sql("SELECT status FROM forge.invoices WHERE member_id=$1", [id])).toEqual([{ status: "void" }]);
    expect(await sql("SELECT 1 FROM forge.memberships WHERE member_id=$1 AND status IN ('active','frozen','scheduled')", [id])).toHaveLength(0);
    expect(await sql("SELECT 1 FROM forge.batch_members WHERE member_id=$1 AND left_on IS NULL", [id])).toHaveLength(0);
  });

  it("removes a student with no records entirely", async () => {
    const made = await call<{ id: string }>("POST", "/members", { body: person({ createLogin: false }) });
    await call("DELETE", "/members/{id}", { params: { id: made.id } });
    expect(await sql("SELECT 1 FROM forge.members WHERE id=$1", [made.id])).toHaveLength(0);
  });
});
