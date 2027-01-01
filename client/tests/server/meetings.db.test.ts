// @vitest-environment node
/**
 * Live classes against a real Postgres with every migration applied, as the restricted runtime
 * role. Runs when FORGE_TEST_DATABASE_URL is set (an empty throwaway database), otherwise skipped.
 */
import { createECDH } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), throttle: async () => 1 }));

import type { MeetingTicket } from "@/lib/meetings/types";
import type { AppPersonal } from "@/lib/student-app/config";
import { makeContext, type Context } from "@/server/api/context";
import type { Session } from "@/server/domain/access";
import { withDatabase } from "@/server/platform/postgres";
import { forgetStudent } from "@/server/features/student-app-shared";
import { runMeetings } from "@/server/features/meetings";

const url = process.env.FORGE_TEST_DATABASE_URL;
const run = Math.random().toString(36).slice(2, 8);
const B = `b_${run}`;
const OTHER = `o_${run}`;
const HOUR = 3_600_000;
/** A device's public key, as a browser gives it. */
const KEY = createECDH("prime256v1").generateKeys("base64url");

const staff = (role: Session["role"] = "owner", name = "asha", branchId = B): Session => ({
  id: "s", userId: `u_${name}_${run}`, role, branchId, branchName: "Main", displayName: name, email: "x@example.com",
  expiresAt: new Date(Date.now() + 1e6), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "",
});
const studentLogin = (memberId: string, branchId = B): Session => ({ ...staff("member", `st_${memberId}`, branchId), memberId });

const contextFor = (db: Parameters<Parameters<typeof withDatabase>[0]>[0], method: string, path: string, options: { body?: object; params?: Record<string, string>; query?: string; version?: number } = {}) =>
  makeContext(new NextRequest(`http://localhost/api/v1${path}${options.query ?? ""}`, {
    method, headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), "if-match": `"${options.version ?? 0}"` },
    ...(method === "GET" ? {} : { body: JSON.stringify(options.body ?? {}) }),
  }), db, options.params ?? {}) as Context;
async function call<T = Record<string, never>>(method: string, path: string, options: { body?: object; id?: string; query?: string; as?: Session; version?: number } = {}): Promise<T> {
  const { routes } = await import("@/server/api/registry");
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return withDatabase(async (db) => {
    const context = contextFor(db, method, path, { ...options, params: options.id ? { id: options.id } : {} });
    context.session = options.as ?? staff();
    const result = await route.handler(context);
    return (result instanceof Response ? await result.json() : result) as T;
  });
}
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));
const schedule = () => withDatabase((db) => runMeetings(contextFor(db, "POST", "/webhooks/access-scheduler")));

/** The rooms, as the API sees them. */
const asked: { room: string; action: string; body: Record<string, unknown> }[] = [];
let room: Record<string, unknown> = {};
const rooms = {
  idFromName: (name: string) => name,
  get: (name: string) => ({ async fetch(address: string, init: RequestInit) {
    const action = new URL(address).pathname.split("/").at(-1)!;
    asked.push({ room: name, action, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return Response.json(action === "end" || action === "status" ? room : { ok: true });
  } }),
};

let phone = 9200000000;
async function student(branchId = B, firstName = "Meera", lastName = "Nair") {
  const { id } = await call<{ id: string }>("POST", "/members", { as: staff("owner", "asha", branchId), body: { firstName, lastName, phone: `+91${++phone}` } });
  await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at,member_id) VALUES ($1,$2,$3,'member','active',false,0,'x',1,now(),$4)", [`u_st_${id}_${run}`, `${id}@example.com`, firstName, id]);
  await phoneAlerts(`u_st_${id}_${run}`, "student");
  return id;
}
const phoneAlerts = (user: string, app: string) => sql("INSERT INTO forge.push_subscriptions (id,user_id,app,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4,$5,$6)", [`sub_${user}`.slice(0, 64), user, app, `https://fcm.googleapis.com/fcm/send/${user}`, KEY, "A".repeat(22)]);
const alerts = async () => (await sql<{ who: string; title: string; body: string; href: string }>("DELETE FROM forge.push_outbox o USING forge.push_subscriptions s WHERE s.id=o.subscription_id RETURNING s.user_id AS who,o.title,o.body,o.href")).sort((x, y) => x.who.localeCompare(y.who));
const inTwoHours = () => new Date(Date.now() + 2 * HOUR).toISOString();
const plan = (extra: object = {}) => ({ title: "Salsa turns", startsAt: inTwoHours(), endsAt: new Date(Date.now() + 3 * HOUR).toISOString(), ...extra });
const create = (extra: object = {}, as?: Session) => call<{ id: string; ids: string[]; version: number; targets: string[] }>("POST", "/meetings", { body: plan(extra), as });
const claims = (ticket: MeetingTicket) => JSON.parse(Buffer.from(ticket.ticket.split(".")[0]!, "base64url").toString()) as Record<string, unknown>;
const row = async (id: string) => (await sql<{ status: string; bytes: number; version: number; targets: string[] }>("SELECT status,bytes_used::float8 AS bytes,version,targets FROM forge.meetings WHERE id=$1", [id]))[0]!;

describe.skipIf(!url)("Live classes on a real database", () => {
  let meera: string;
  let ravi: string;
  beforeAll(async () => {
    Object.assign(process.env, { FORGE_DATABASE_URL: url, FORGE_APP_SECRET: "a".repeat(43), FORGE_REALTIME_APP_ID: "app", FORGE_REALTIME_APP_SECRET: "secret" });
    // Alerts stay in the outbox, where the tests read them.
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = { env: { MEETINGS: rooms }, ctx: {}, cf: {} };
    for (const branch of [B, OTHER]) await sql("INSERT INTO forge.branches VALUES ($1,$2,'Asia/Kolkata','INR','IN',4,false,1,now())", [branch, `B Elite ${branch}`]);
    for (const [name, role] of [["asha", "owner"], ["kiran", "trainer"], ["dev", "trainer"]] as const) {
      await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,$3,$4,'active',false,0,'x',1,now())", [`u_${name}_${run}`, `${name}_${run}@example.com`, name, role]);
      if (role === "trainer") await sql("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [`u_${name}_${run}`, B]);
    }
    await phoneAlerts(`u_kiran_${run}`, "staff");
    await sql("UPDATE forge.meetings SET bytes_used=0");
    meera = await student();
    ravi = await student(B, "Ravi", "Kapoor");
  });
  beforeEach(async () => { asked.length = 0; room = {}; await alerts(); });

  it("invites the chosen students and the host, and shows the class only in their apps", async () => {
    const { id } = await create({ targets: [`student:${meera}`], hostId: `u_kiran_${run}` });
    const sent = await alerts();
    expect(sent.map((a) => a.who)).toEqual([`u_kiran_${run}`, `u_st_${meera}_${run}`]);
    expect(sent[1]).toMatchObject({ title: "You're invited: Salsa turns", href: `/app/#/live/${id}` });
    expect(sent[1]!.body).toMatch(/^\w{3} \d+ \w{3}, \d+:\d\d (am|pm)$/);
    const mine = async (member: string) => (await call<{ me: { data: AppPersonal } }>("GET", "/app/sync", { as: studentLogin(member) })).me.data.meetings.filter((m) => m.id === id);
    expect(await mine(meera)).toMatchObject([{ title: "Salsa turns", host: "kiran", status: "scheduled", format: "class" }]);
    expect(await mine(ravi)).toEqual([]);
    // Another instructor sees neither the class nor its room.
    const list = (as: Session) => call<{ items: { id: string }[]; ready: string; used: { limit: number } }>("GET", "/meetings", { as });
    expect((await list(staff("trainer", "kiran"))).items.map((m) => m.id)).toContain(id);
    expect((await list(staff("trainer", "dev"))).items).toEqual([]);
    await expect(call("POST", "/meetings/{id}/ticket", { id, as: staff("trainer", "dev") })).rejects.toThrow("not found");
    expect(await list(staff())).toMatchObject({ ready: "ready", used: { limit: 950e9 } });
  });

  it("repeats weekly at the same time and cancels the rest of a series", async () => {
    const { ids } = await create({ targets: [`student:${meera}`], repeatWeeks: 3 });
    const starts = await sql<{ at: Date }>("SELECT starts_at AS at FROM forge.meetings WHERE id=ANY($1::text[]) ORDER BY 1", [ids]);
    expect(starts.map((s) => +s.at - +starts[0]!.at)).toEqual([0, 7 * 24 * HOUR, 14 * 24 * HOUR]);
    expect((await alerts()).map((a) => a.body).join()).toContain("Every week from");
    expect(await call("POST", "/meetings/{id}/cancel", { id: ids[1], body: { series: true } })).toEqual({ cancelled: 2 });
    expect((await row(ids[0]!)).status).toBe("scheduled");
    expect((await alerts())[0]!.title).toBe("Cancelled: Salsa turns");
    await expect(call("PATCH", "/meetings/{id}", { id: ids[1], version: 2, body: { title: "x" } })).rejects.toThrow("cancelled");
  });

  it("refuses wrong guests, times and formats", async () => {
    const stranger = await student(OTHER);
    await expect(create({ targets: [`student:${stranger}`] })).rejects.toThrow("no longer exists");
    await expect(create({ targets: ["all"] })).rejects.toThrow("Choose who to invite");
    await expect(create({ access: "everyone", startsAt: new Date(Date.now() - HOUR).toISOString() })).rejects.toThrow("has not passed");
    await expect(create({ access: "everyone", format: "party" })).rejects.toThrow("format");
    await expect(create({ access: "everyone", hostId: `u_st_${meera}_${run}` })).rejects.toThrow("host");
  });

  it("lets invited students straight in and leaves the others for the host to admit", async () => {
    const { id } = await create({ targets: [`student:${meera}`], startsAt: new Date(Date.now() + 5 * 60_000).toISOString() });
    await alerts();
    const open = async (member: string, branchId?: string) => claims(await call<MeetingTicket>("POST", "/app/live/{id}/ticket", { id, as: studentLogin(member, branchId) }));
    expect(await open(meera)).toMatchObject({ host: false, direct: true, name: "Meera N.", full: "Meera Nair", member: meera });
    expect(await open(ravi)).toMatchObject({ host: false, direct: false, record: false });
    expect(await call("GET", "/app/live/{id}", { id, as: studentLogin(ravi) })).toMatchObject({ invited: false, title: "Salsa turns" });
    await expect(open(meera, OTHER)).rejects.toThrow("another branch");

    // The first host starts the class and the invited students are told once.
    const host = await call<MeetingTicket>("POST", "/meetings/{id}/ticket", { id });
    expect(claims(host)).toMatchObject({ host: true, record: true, direct: true, budget: 950e9 });
    await call("POST", "/meetings/{id}/ticket", { id });
    expect((await alerts()).map((a) => [a.who, a.title])).toEqual([[`u_st_${meera}_${run}`, "Salsa turns has started"]]);

    // Inviting during the class opens the door for whoever waits.
    expect(await call("POST", "/meetings/{id}/invites", { id, body: { memberIds: [ravi, meera] } })).toMatchObject({ added: 1 });
    expect(asked.at(-1)).toMatchObject({ room: `${B}:${id}`, action: "admit" });
    expect(new Set(asked.at(-1)!.body.members as string[])).toEqual(new Set([ravi, meera]));
    expect(await open(ravi)).toMatchObject({ direct: true });
    expect((await alerts()).map((a) => a.title)).toEqual(["Join now: Salsa turns", "Join now: Salsa turns"]);

    // Ending saves who was there.
    const at = Date.now();
    room = { bytes: 5_000_000, people: [
      { user: `u_asha_${run}`, member: null, name: "asha", first: at - 600_000, last: at, seconds: 600 },
      { user: `u_st_${meera}_${run}`, member: meera, name: "Meera Nair", first: at - 300_000, last: at, seconds: 290 },
      { user: "u_gone", member: "mem_gone", name: "Gone", first: at, last: at, seconds: 1 },
    ] };
    expect(await call("POST", "/meetings/{id}/end", { id })).toEqual({ ended: true, people: 3 });
    expect(asked.map((x) => x.action).slice(-2)).toEqual(["end", "forget"]);
    expect(await row(id)).toMatchObject({ status: "ended", bytes: 5_000_000 });
    const after = await call<{ attendance: { name: string }[]; missed: { id: string }[] }>("GET", "/meetings/{id}", { id });
    expect(after.attendance.map((p) => p.name)).toEqual(["asha", "Meera Nair"]);
    expect(after.missed.map((p) => p.id)).toEqual([ravi]);
    expect((await call<{ items: { id: string; attended: number }[] }>("GET", "/meetings", { query: "?view=past" })).items.find((m) => m.id === id)).toMatchObject({ attended: 1 });
    await expect(open(meera)).rejects.toThrow("has ended");
  });

  it("gives hosts a link that lets a guest ask to come in, and nobody without its secret part", async () => {
    const { id } = await create({ targets: [`student:${meera}`], startsAt: new Date().toISOString() });
    const { joinCode } = await call<MeetingTicket>("POST", "/meetings/{id}/ticket", { id });
    const listed = await call<{ items: { id: string; joinCode: string }[] }>("GET", "/meetings");
    expect(listed.items.find((m) => m.id === id)?.joinCode).toBe(joinCode);
    await expect(call("POST", "/guest/live/{id}", { id, body: { code: "x".repeat(24) } })).rejects.toThrow("does not work");
    expect(await call("POST", "/guest/live/{id}", { id, body: { code: joinCode } })).toMatchObject({ title: "Salsa turns", host: expect.any(String) });
    const ask = { code: joinCode, name: "  Priya \n Shah ", key: "k".repeat(32) };
    const ticket = await call<MeetingTicket>("POST", "/guest/live/{id}/ticket", { id, body: ask });
    expect(claims(ticket)).toMatchObject({ branch: B, member: null, name: "Priya Shah (guest)", host: false, record: false, direct: false, guest: true });
    expect(ticket.joinCode).toBeUndefined();
    // The same browser is the same guest, and another class's code does not open this one.
    expect(claims(await call<MeetingTicket>("POST", "/guest/live/{id}/ticket", { id, body: ask })).user).toBe(claims(ticket).user);
    const other = await create({ targets: [`student:${meera}`] });
    await expect(call("POST", "/guest/live/{id}/ticket", { id: other.id, body: ask })).rejects.toThrow("does not work");
  });

  it("saves how the branch's classes use data, and gives it to every room that opens", async () => {
    const list = () => call<{ video: Record<string, unknown> }>("GET", "/meetings");
    expect((await list()).video).toEqual({ saver: true, codecs: true, dtx: true, direct: true, screenFps: 0, grid: 9, version: 0 });
    const next = { saver: false, codecs: true, dtx: false, direct: true, screenFps: 15, grid: 16 };
    expect(await call("PUT", "/meetings/video", { body: next })).toEqual({ ...next, version: 1 });
    expect((await list()).video).toEqual({ ...next, version: 1 });
    // Someone else saved first, and values that are not on the list.
    await expect(call("PUT", "/meetings/video", { body: next })).rejects.toMatchObject({ status: 412 });
    await expect(call("PUT", "/meetings/video", { body: { ...next, grid: 100 }, version: 1 })).rejects.toThrow("from the list");
    const { id } = await call<{ id: string }>("POST", "/meetings", { body: plan({ access: "everyone" }) });
    const { ticket } = await call<MeetingTicket>("POST", "/meetings/{id}/ticket", { id });
    expect(JSON.parse(Buffer.from(ticket.split(".")[0]!, "base64url").toString())).toMatchObject({ options: next });
    await sql("DELETE FROM forge.settings WHERE branch_id=$1", [B]);
  });

  it("keeps students out until 15 minutes before, and everyone out when the month is used up", async () => {
    const { id } = await create({ access: "everyone" });
    await expect(call("POST", "/app/live/{id}/ticket", { id, as: studentLogin(ravi) })).rejects.toThrow("opens 15 minutes before");
    process.env.FORGE_LIVE_MONTHLY_GB = "0.001";
    await expect(call("POST", "/meetings/{id}/ticket", { id })).rejects.toThrow("used up");
    delete process.env.FORGE_LIVE_MONTHLY_GB;
    expect((await row(id)).status).toBe("scheduled");
  });

  it("moves a class, tells the students and reminds them again", async () => {
    const { id, version } = await create({ targets: [`student:${meera}`], remindMinutes: 30, startsAt: new Date(Date.now() + 20 * 60_000).toISOString() });
    await alerts();
    expect((await schedule()).reminders).toBe(1);
    expect((await alerts()).map((a) => a.title)).toContain("Salsa turns starts soon");
    expect((await schedule()).reminders).toBe(0);
    await call("PATCH", "/meetings/{id}", { id, version, body: { startsAt: new Date(Date.now() + 25 * 60_000).toISOString() } });
    expect((await alerts()).map((a) => a.title)).toContain("New time: Salsa turns");
    expect((await schedule()).reminders).toBe(1);
    await alerts();
    await call("PATCH", "/meetings/{id}", { id, version: version + 1, body: { targets: [`student:${meera}`, `student:${ravi}`] } });
    expect((await alerts()).map((a) => a.who)).toEqual([`u_st_${ravi}_${run}`]);
    await expect(call("PATCH", "/meetings/{id}", { id, version, body: { title: "Late" } })).rejects.toThrow("version");
    expect(await call("POST", "/meetings/{id}/remind", { id })).toEqual({ devices: 2 });
    await expect(call("POST", "/meetings/{id}/remind", { id })).rejects.toThrow("still going out");
  });

  it("closes forgotten classes once no host is left, and always after four hours", async () => {
    const live = async (hoursOver: number) => {
      const { id } = await create({ targets: [`student:${meera}`] });
      await call("POST", "/meetings/{id}/ticket", { id });
      await sql("UPDATE forge.meetings SET starts_at=now()-$2*interval '1 hour'-interval '1 hour',ends_at=now()-$2*interval '1 hour' WHERE id=$1", [id, hoursOver]);
      return id;
    };
    const running = await live(1);
    room = { hosts: 1, people: [], bytes: 0 };
    expect((await schedule()).closed).toBe(0);
    room = { hosts: 0, people: [], bytes: 7 };
    expect((await schedule()).closed).toBe(1);
    expect(await row(running)).toMatchObject({ status: "ended", bytes: 7 });
    const late = await live(5);
    room = { hosts: 2, people: [], bytes: 0 };
    await schedule();
    expect((await row(late)).status).toBe("ended");
    // Nobody ever started this one.
    const { id } = await create({ targets: [`student:${meera}`] });
    await sql("UPDATE forge.meetings SET starts_at=now()-interval '5 hours',ends_at=now()-interval '4 hours' WHERE id=$1", [id]);
    await schedule();
    expect((await row(id)).status).toBe("ended");
  });

  it("forgets a student who is erased", async () => {
    const gone = await student(B, "Tara", "Rao");
    const alone = await create({ targets: [`student:${gone}`] });
    const both = await create({ targets: [`student:${gone}`, `student:${ravi}`] });
    await sql("INSERT INTO forge.meeting_attendance VALUES ($1,'u_x',$2,$3,'Tara Rao',now(),now(),5)", [both.id, B, gone]);
    await withDatabase((db) => { const context = contextFor(db, "POST", "/members"); context.session = staff(); return forgetStudent(context, B, gone); });
    expect((await row(alone.id)).status).toBe("cancelled");
    expect(await row(both.id)).toMatchObject({ status: "scheduled", targets: [`student:${ravi}`] });
    expect(await sql("SELECT 1 FROM forge.meeting_attendance WHERE member_id=$1", [gone])).toEqual([]);
  });
});
