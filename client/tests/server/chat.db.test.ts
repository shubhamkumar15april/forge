// @vitest-environment node
/**
 * Batch chats and automatic student logins against a real Postgres with every migration
 * applied, as the restricted runtime role. Runs when FORGE_TEST_DATABASE_URL is set
 * (an empty throwaway database), otherwise it is skipped. Supabase Auth is stood in for.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const provisioned = vi.hoisted(() => [] as { email: string; password: string }[]);
vi.mock("@/server/features/identity/credentials", async (original) => ({
  ...await original<object>(),
  throttle: async () => 1,
  provisionAccount: async (_context: unknown, email: string, password: string) => {
    const uid = crypto.randomUUID();
    const c = new (await import("pg")).Client({ connectionString: process.env.FORGE_TEST_DATABASE_URL!.replace("forge_runtime@", "postgres@") });
    await c.connect();
    try { await c.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [uid, email]); } finally { await c.end(); }
    provisioned.push({ email, password });
    return uid;
  },
}));
const rooms = vi.hoisted(() => ({ removed: [] as string[], refreshed: [] as string[][] }));
vi.mock("@/server/platform/chat-rooms", async (original) => ({
  ...await original<object>(),
  chatAvailable: () => true,
  removeFromRoom: async (_branch: string, group: string, member: string) => { rooms.removed.push(`${group}:${member}`); },
  refreshRooms: async (_branch: string, groups: string[]) => { rooms.refreshed.push(groups); },
}));

import { makeContext, type Context } from "@/server/api/context";
import { withDatabase } from "@/server/platform/postgres";
import { gymDay } from "@/server/domain/dates";
import { defaultSettings } from "@/lib/student-app/config";
import type { Session } from "@/server/domain/access";

const url = process.env.FORGE_TEST_DATABASE_URL;
const run = randomUUID().slice(0, 6);
const B = `b_${run}`;
const today = gymDay("Asia/Kolkata");

const staff = (role = "owner", extra: Partial<Session> = {}): Session => ({
  id: "s", userId: `u_${role}_${run}`, role: role as Session["role"], branchId: B, branchName: "Main", displayName: "Asha", email: "x@example.com",
  expiresAt: new Date(Date.now() + 1e6), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "", ...extra,
});

/** Calls one route the way the dispatcher does. */
async function call<T = Record<string, never>>(method: string, path: string, options: { body?: object; params?: Record<string, string>; as?: Session; query?: string; version?: number } = {}): Promise<T> {
  const { routes } = await import("@/server/api/registry");
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return withDatabase(async (db) => {
    const request = new NextRequest(`http://localhost/api/v1${path}${options.query ?? ""}`, {
      method, headers: { "content-type": "application/json", "idempotency-key": randomUUID(), "if-match": `"${options.version ?? 1}"` },
      ...(method === "GET" ? {} : { body: JSON.stringify(options.body ?? {}) }),
    });
    const context = makeContext(request, db, options.params ?? {}) as Context;
    context.session = options.as ?? staff();
    const result = await route.handler(context);
    return (result instanceof Response ? await result.json() : result) as T;
  });
}
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));

interface NewStudent { id: string; appLogin?: { status: string; reason?: string; email?: string } }
let phone = 9100000000;
const addStudent = (extra: object = {}) => call<NewStudent>("POST", "/members", { body: { firstName: "Meera", lastName: "Nair", phone: String(++phone), email: `s${phone}-${run}@example.com`, ...extra } });
const groups = async (as?: Session) => (await call<{ groups: { id: string; students: number | null }[] }>("GET", "/chat/groups", { as })).groups;
const chatOf = async (batchId: string) => (await sql<{ member_id: string }>("SELECT member_id FROM forge.chat_members WHERE batch_id=$1 ORDER BY member_id", [batchId])).map((r) => r.member_id);

let batchId: string;
let styleId: string;
const newBatch = async (name: string, start: string, extra: object = {}) => (await call<{ id: string }>("POST", "/batches", {
  body: { name, styleId, weekdays: [1, 3], startTime: start, durationMinutes: 60, capacity: 20, startsOn: today, ...extra },
})).id;

describe.skipIf(!url)("Group chat and student logins on a real database", () => {
  beforeAll(async () => {
    process.env.FORGE_DATABASE_URL = url;
    process.env.FORGE_APP_SECRET = "a".repeat(43);
    await sql("INSERT INTO forge.branches VALUES ($1,'B Elite','Asia/Kolkata','INR','+91',4,false,1,now())", [B]);
    for (const role of ["owner", "trainer"]) {
      await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,'Asha',$3,'active',false,0,'x',1,now())",
        [`u_${role}_${run}`, `${role}${run}@example.com`, role]);
    }
    styleId = (await call<{ id: string }>("POST", "/dance-styles", { body: { name: "Kathak" } })).id;
    batchId = await newBatch("Juniors", "17:00");
  });

  it("gives every new batch a chat group", async () => {
    expect(await groups()).toEqual([{ id: "academy", name: "Whole academy", students: null, custom: false }, { id: batchId, name: "Juniors", students: 0, custom: false }]);
  });

  it("creates the app login with the email and mobile number, once, and joins the chosen groups", async () => {
    provisioned.length = 0;
    const student = await addStudent({ chatGroupIds: [batchId, "academy"] });
    expect(student.appLogin).toMatchObject({ status: "created" });
    expect(provisioned).toEqual([{ email: student.appLogin!.email, password: String(phone) }]);
    expect(await chatOf(batchId)).toEqual([student.id]);
    const [user] = await sql("SELECT role,status,must_change_password,member_id FROM forge.users WHERE email=$1", [student.appLogin!.email]);
    expect(user).toEqual({ role: "member", status: "active", must_change_password: false, member_id: student.id });
    expect(await call("GET", "/members/{id}", { params: { id: student.id } })).toMatchObject({ appLogin: { email: student.appLogin!.email, passwordIsMobile: true, disabled: false } });
    expect(await call("POST", "/members/{id}/app-login", { params: { id: student.id } })).toMatchObject({ status: "exists" });
    expect(provisioned).toHaveLength(1);
    await expect(addStudent({ chatGroupIds: ["bat_nope"] })).rejects.toThrow(/no longer exists/);
  });

  it("saves the student even when no login can be made, and says why", async () => {
    const first = await addStudent();
    const sibling = await addStudent({ email: first.appLogin!.email });
    expect(sibling.appLogin).toMatchObject({ status: "skipped", reason: expect.stringContaining("already signs someone else in") });
    expect((await addStudent({ email: null })).appLogin).toMatchObject({ status: "skipped", reason: expect.stringContaining("email") });
    const noPhone = await addStudent({ phone: null });
    expect(noPhone.appLogin).toMatchObject({ status: "skipped", reason: expect.stringContaining("mobile number") });
    expect((await addStudent({ createLogin: false })).appLogin).toBeUndefined();
    // Once the number is added, the profile button finishes the job.
    await call("PATCH", "/members/{id}", { params: { id: noPhone.id }, body: { phone: "9199999999" } });
    expect(await call("POST", "/members/{id}/app-login", { params: { id: noPhone.id } })).toMatchObject({ status: "created" });
  });

  it("makes a login and joins chats when enrolling a new student or converting an enquiry", async () => {
    await sql("INSERT INTO forge.plans VALUES ($1,$2,'Monthly','',true,1,now())", [`p_${run}`, B]);
    await sql("INSERT INTO forge.plan_versions VALUES ($1,$2,1,30,250000,'INR',true,10,'2020-01-01',now())", [`pv_${run}`, `p_${run}`]);
    const enrolled = await call<{ member: { id: string }; invoice: { id: string }; appLogin: object }>("POST", "/enrollments", {
      body: { member: { firstName: "Ravi", lastName: "K", phone: "9111111111", email: `ravi-${run}@example.com` }, planVersionId: `pv_${run}`, startDate: today, chatGroupIds: [batchId] },
    });
    expect(enrolled.appLogin).toMatchObject({ status: "created" });
    expect(enrolled.invoice.id).toBeTruthy();
    expect(await chatOf(batchId)).toContain(enrolled.member.id);
    const lead = await call<{ id: string }>("POST", "/leads", { body: { firstName: "Isha", lastName: "S", phone: "9122222222", email: `isha-${run}@example.com`, source: "walk-in" } });
    expect(await call("POST", "/leads/{id}/convert", { params: { id: lead.id } })).toMatchObject({ appLogin: { status: "created" } });
  });

  it("joins the batch chat on assignment unless unticked, and leaves it with the batch", async () => {
    const batch = await newBatch("Seniors", "19:00");
    const [a, b] = [await addStudent({ createLogin: false }), await addStudent({ createLogin: false })];
    await call("POST", "/batches/{id}/students", { params: { id: batch }, body: { memberId: a.id } });
    await call("POST", "/batches/{id}/students", { params: { id: batch }, body: { memberId: b.id, joinChat: false } });
    expect(await chatOf(batch)).toEqual([a.id]);
    const detail = await call<{ students: { id: string; inChat: boolean }[] }>("GET", "/batches/{id}", { params: { id: batch } });
    expect(Object.fromEntries(detail.students.map((s) => [s.id, s.inChat]))).toEqual({ [a.id]: true, [b.id]: false });

    await call("POST", "/chat/groups/{id}/students", { params: { id: batch }, body: { memberId: b.id } });
    expect(await chatOf(batch)).toEqual([a.id, b.id].sort());
    await call("POST", "/batches/{id}/students/{memberId}/remove", { params: { id: batch, memberId: a.id } });
    await call("POST", "/chat/groups/{id}/students/{memberId}/remove", { params: { id: batch, memberId: b.id } });
    expect(await chatOf(batch)).toEqual([]);
    expect(rooms.removed).toEqual(expect.arrayContaining([`${batch}:${a.id}`, `${batch}:${b.id}`]));
  });

  it("lets only the people in a group open it", async () => {
    const student = await addStudent({ chatGroupIds: [batchId] });
    const outsider = await addStudent();
    const login = async (memberId: string) => {
      const [user] = await sql<{ id: string }>("SELECT id FROM forge.users WHERE member_id=$1", [memberId]);
      return staff("member", { userId: user!.id, memberId });
    };
    const ticket = async (path: string, group: string, as: Session) => call<{ ticket: string; rules: object; moderator: boolean }>("POST", path, { params: { id: group }, as });
    const claims = (t: { ticket: string }) => JSON.parse(Buffer.from(t.ticket.split(".")[0]!, "base64url").toString());

    const mine = await ticket("/app/chat/{id}/ticket", batchId, await login(student.id));
    expect(claims(mine)).toMatchObject({ branch: B, group: batchId, member: student.id, name: "Meera N.", full: "Meera Nair", staff: false, rules: { text: true, pictures: false } });
    expect(mine.moderator).toBe(false);
    await expect(ticket("/app/chat/{id}/ticket", batchId, await login(outsider.id))).rejects.toThrow(/not in this group/);
    expect(claims(await ticket("/app/chat/{id}/ticket", "academy", await login(outsider.id)))).toMatchObject({ group: "academy" });

    expect(claims(await ticket("/chat/groups/{id}/ticket", batchId, staff()))).toMatchObject({ staff: true, member: null });
    const trainer = staff("trainer", { trainerId: "tr_other" });
    await expect(ticket("/chat/groups/{id}/ticket", batchId, trainer)).rejects.toThrow(/not found/);
    expect((await groups(trainer)).map((g) => g.id)).toEqual(["academy"]);

    const sync = await call<{ me: { data: { chats: { id: string }[] } } }>("GET", "/app/sync", { as: await login(student.id) });
    expect(sync.me.data.chats).toEqual([{ id: batchId, name: "Juniors" }]);

    // An archived batch's chat is closed to everyone.
    const closing = await newBatch("Summer", "08:00");
    await call("POST", "/chat/groups/{id}/students", { params: { id: closing }, body: { memberId: student.id } });
    await sql("UPDATE forge.batches SET status='archived' WHERE id=$1", [closing]);
    await expect(ticket("/app/chat/{id}/ticket", closing, await login(student.id))).rejects.toThrow(/not in this group/);
  });

  it("gives a student an upload link only for what the group allows", async () => {
    Object.assign(process.env, { FORGE_R2_ACCOUNT_ID: "0".repeat(32), FORGE_MEDIA_BUCKET: "forge-media", FORGE_R2_ACCESS_KEY_ID: "key", FORGE_R2_SECRET_ACCESS_KEY: "secret" });
    vi.stubGlobal("fetch", async () => new Response("<ListBucketResult></ListBucketResult>"));
    try {
      const student = await addStudent({ chatGroupIds: [batchId] });
      const [user] = await sql<{ id: string }>("SELECT id FROM forge.users WHERE member_id=$1", [student.id]);
      const as = staff("member", { userId: user!.id, memberId: student.id });
      const upload = (path: string, contentType: string, who: Session) => call<{ ref: string; kind: string; uploadUrl: string }>("POST", path, { params: { id: batchId }, body: { contentType, size: 1000 }, as: who });
      await expect(upload("/app/chat/{id}/files", "image/webp", as)).rejects.toThrow(/switched this off/);
      await expect(upload("/app/chat/{id}/files", "text/html", as)).rejects.toThrow(/Only photos/);
      const sent = await upload("/chat/groups/{id}/files", "image/webp", staff());
      expect(sent.kind).toBe("picture");
      expect(sent.ref).toMatch(new RegExp(`^chat/${B}/${batchId}/[a-f0-9]{32}\\.webp$`));
      expect(sent.uploadUrl).toContain("content-length");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reconnects open chats only when the sending rules change", async () => {
    rooms.refreshed.length = 0;
    const settings = defaultSettings();
    const save = async (version: number) => (await call<{ version: number }>("PUT", "/app/settings", { body: settings, version })).version;
    const first = await save(0);
    expect(rooms.refreshed).toHaveLength(0);
    settings.extras.chat.students.links = false;
    const second = await save(first);
    expect(rooms.refreshed).toHaveLength(1);
    expect(rooms.refreshed[0]).toEqual(expect.arrayContaining(["academy", batchId]));
    await save(second);
    expect(rooms.refreshed).toHaveLength(1);

    // What the academy saved is what the server enforces.
    const student = await addStudent({ chatGroupIds: [batchId] });
    const [user] = await sql<{ id: string }>("SELECT id FROM forge.users WHERE member_id=$1", [student.id]);
    const as = staff("member", { userId: user!.id, memberId: student.id });
    const ticket = await call<{ rules: { links: boolean } }>("POST", "/app/chat/{id}/ticket", { params: { id: batchId }, as });
    expect(ticket.rules.links).toBe(false);
  });

  it("lets staff make a group without a batch, fill it and delete it", async () => {
    const made = await call<{ id: string }>("POST", "/chat/groups", { body: { name: "Recital team" } });
    await expect(call("POST", "/chat/groups", { body: { name: "recital TEAM" } })).rejects.toThrow(/already a group/);
    const student = await addStudent({ chatGroupIds: [made.id] });
    await call("POST", "/chat/groups/{id}/students/{memberId}/remove", { params: { id: made.id, memberId: student.id } });
    await call("POST", "/chat/groups/{id}/students", { params: { id: made.id }, body: { memberId: student.id } });
    expect(await groups()).toContainEqual({ id: made.id, name: "Recital team", students: 1, custom: true });

    const [user] = await sql<{ id: string }>("SELECT id FROM forge.users WHERE member_id=$1", [student.id]);
    const as = staff("member", { userId: user!.id, memberId: student.id });
    const open = () => call<{ group: { name: string } }>("POST", "/app/chat/{id}/ticket", { params: { id: made.id }, as });
    expect((await open()).group.name).toBe("Recital team");

    await call("POST", "/chat/groups/{id}/remove", { params: { id: made.id } });
    expect((await groups()).map((g) => g.id)).not.toContain(made.id);
    await expect(open()).rejects.toThrow(/not in this group/);
    expect(await chatOf(made.id)).toEqual([]);
  });

  it("keeps a batch's fee with it, and shows the amount only to people who may see fee plans", async () => {
    const plan = await call<{ id: string }>("POST", "/plans", { body: { name: "Juniors fee", durationDays: 30, priceMinor: 200, freezeAllowed: false, maxFreezeDays: 0 } });
    const id = await newBatch("With fee", "06:00", { planId: plan.id });
    type Row = { id: string; planId: string | null; feeMinor: number | null; feeDays: number | null; feeVersionId: string | null };
    const listed = async (as?: Session) => (await call<{ items: Row[] }>("GET", "/batches", { as })).items.find((b) => b.id === id);
    expect(await listed()).toMatchObject({ planId: plan.id, feeMinor: 200, feeDays: 30 });
    expect((await listed())!.feeVersionId).toBeTruthy();
    const [trainer] = await sql<{ id: string }>("INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES ($1,$2,'Ravi','','active',1,now()) RETURNING id", [`tr_${run}`, B]);
    await sql("UPDATE forge.batches SET instructor_id=$2 WHERE id=$1", [id, trainer!.id]);
    expect(await listed(staff("trainer", { trainerId: trainer!.id }))).toMatchObject({ planId: null, feeMinor: null });
    await expect(newBatch("Bad fee", "07:00", { planId: "pl_elsewhere" })).rejects.toThrow(/Fee plan not found/);
  });
});
