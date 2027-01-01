// @vitest-environment node
/**
 * Courses against a real Postgres with every migration applied, as the restricted runtime role.
 * Runs when FORGE_TEST_DATABASE_URL is set (an empty throwaway database), otherwise it is skipped.
 */
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), throttle: async () => 1 }));

import { importKey, openPiece, sealPiece } from "@/lib/courses/cipher";
import { fromBase64, type VideoTicket } from "@/lib/courses/shared";
import type { AppContent, AppPersonal } from "@/lib/student-app/config";
import { makeContext, type Context } from "@/server/api/context";
import type { Session } from "@/server/domain/access";
import { withDatabase } from "@/server/platform/postgres";

const url = process.env.FORGE_TEST_DATABASE_URL;
const SECRET = "Zq7vR2mK9xT4bN8cW3pL6sHd";
const run = Math.random().toString(36).slice(2, 8);
const B = `b_${run}`;
const OTHER = `o_${run}`;

const staff = (role: Session["role"] = "owner", branchId = B): Session => ({
  id: "s", userId: `u_${run}`, role, branchId, branchName: "Main", displayName: "Asha", email: "x@example.com",
  expiresAt: new Date(Date.now() + 1e6), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "",
});
const studentLogin = (memberId: string): Session => ({ ...staff("member"), memberId });

async function call<T = Record<string, never>>(method: string, path: string, options: { body?: object; raw?: string; id?: string; params?: Record<string, string>; query?: string; as?: Session | null; version?: number; headers?: Record<string, string> } = {}): Promise<T> {
  const { routes } = await import("@/server/api/registry");
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return withDatabase(async (db) => {
    const request = new NextRequest(`http://localhost/api/v1${path}${options.query ?? ""}`, {
      method, headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), "if-match": `"${options.version ?? 0}"`, ...options.headers },
      ...(method === "GET" ? {} : { body: options.raw ?? JSON.stringify(options.body ?? {}) }),
    });
    const context = makeContext(request, db, options.params ?? (options.id ? { id: options.id } : {})) as Context;
    context.session = options.as === undefined ? staff() : options.as;
    const result = await route.handler(context);
    return (result instanceof Response ? await result.json() : result) as T;
  });
}
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));

/** A small Razorpay and a small R2 behind one fetch. */
const links = new Map<string, Record<string, unknown>>();
const bucket = new Map<string, Uint8Array<ArrayBuffer>>();
const payments = new Map<string, object>();
let n = 0;
async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const address = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  if (address.hostname.endsWith("r2.cloudflarestorage.com")) {
    const key = decodeURIComponent(address.pathname.replace(/^\/[^/]+\/?/, ""));
    if (method === "PUT") { bucket.set(key, new Uint8Array(await new Response(init!.body).arrayBuffer())); return new Response(); }
    if (method === "POST") {
      for (const [, name] of String(init!.body).matchAll(/<Key>([^<]+)<\/Key>/g)) bucket.delete(name!);
      return new Response("<DeleteResult></DeleteResult>");
    }
    if (method === "DELETE") { bucket.delete(key); return new Response(null, { status: 204 }); }
    if (key) return bucket.has(key) ? new Response(bucket.get(key)) : new Response("", { status: 404 });
    const prefix = address.searchParams.get("prefix") ?? "";
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${[...bucket].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => `<Contents><Key>${k}</Key><LastModified>${new Date().toISOString()}</LastModified><Size>${v.length}</Size></Contents>`).join("")}</ListBucketResult>`);
  }
  const path = address.pathname.replace("/v1", "");
  if (path === "/payment_links") {
    const link = { ...JSON.parse(String(init!.body)) as object, id: `plink_${run}${++n}`, short_url: `https://rzp.io/rzp/${n}`, status: "created" };
    links.set(link.id, link);
    return json(link);
  }
  const [, kind, id, action] = path.split("/");
  if (kind === "payments") return json(payments.get(id!) ?? { items: [] });
  const link = links.get(id!);
  if (!link) return json({ items: [] });
  if (action === "cancel") {
    if (link.status !== "created") return json({ error: { description: "Not allowed" } }, 400);
    link.status = "cancelled";
  }
  return json(link);
}
/** The student pays the page. Razorpay's message arrives only when `tell` is true. */
async function pay(link: Record<string, unknown>, tell = true) {
  const payment = { id: `pay_${run}${++n}`, amount: link.amount, currency: "INR", status: "captured", method: "upi", fee: 10, created_at: Math.floor(Date.now() / 1000) };
  payments.set(payment.id, payment);
  Object.assign(link, { status: "paid", payments: [{ payment_id: payment.id, status: "captured", amount: link.amount }] });
  if (!tell) return null;
  const raw = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: link }, payment: { entity: payment } }, created_at: Math.floor(Date.now() / 1000) });
  const send = () => call<{ matched: boolean; paymentId: string | null }>("POST", "/webhooks/payments/{branchId}", {
    raw, params: { branchId: B }, as: null,
    headers: { "x-razorpay-signature": createHmac("sha256", SECRET).update(raw).digest("hex"), "x-razorpay-event-id": crypto.randomUUID() },
  });
  const first = await send();
  await send();
  return first;
}
const newestLink = () => [...links.values()].at(-1)!;

let phone = 9100000000;
async function student(branchId = B) {
  const { id } = await call<{ id: string }>("POST", "/members", { as: staff("owner", branchId), body: { firstName: "Meera", lastName: "Nair", phone: `+91${++phone}` } });
  return id;
}
const sync = async (memberId: string) => {
  const r = await call<{ content: { data: AppContent }; me: { data: AppPersonal } }>("GET", "/app/sync", { as: studentLogin(memberId) });
  return { courses: r.content.data.courses, me: r.me.data };
};
async function video(text = "moof mdat of a dance lesson") {
  const { videoId, key } = await call<{ videoId: string; key: string }>("POST", "/courses/videos", { body: { hd: true, size: 5000 } });
  const { urls } = await call<{ urls: string[] }>("POST", "/courses/videos/{id}/links", { id: videoId, body: { from: 0 } });
  const cipher = await importKey(fromBase64(key), "encrypt");
  const pieces: [number, number][] = [];
  for (const [i, part] of [text, `${text} two`].entries()) {
    const sealed = await sealPiece(cipher, videoId, i, new TextEncoder().encode(part));
    await fakeFetch(urls[i]!, { method: "PUT", body: sealed });
    pieces.push([i * 8000, sealed.byteLength]);
  }
  const finish = (sent: unknown = pieces) => call("POST", "/courses/videos/{id}/finish", { id: videoId, body: { mime: 'video/mp4; codecs="avc1.640028, mp4a.40.2"', init: "AAAA", seconds: 16, pieces: JSON.stringify(sent) } });
  return { videoId, key, pieces, finish };
}
async function course(extra: object = {}, publish = true) {
  const { id } = await call<{ id: string }>("POST", "/courses", { body: { title: "Bharatanatyam basics", priceMinor: 100000, ...extra } });
  const film = await video();
  await film.finish();
  const lesson = await call<{ id: string }>("POST", "/courses/{id}/lessons", { id, body: { title: "Adavus", section: "Week 1", videoId: film.videoId } });
  if (publish) await call("PATCH", "/courses/{id}", { id, version: 1, body: { status: "published" } });
  return { id, lessonId: lesson.id, ...film };
}
const buy = (id: string, memberId: string, couponCode?: string) => call<{ url?: string; owned?: boolean }>("POST", "/app/courses/{id}/buy", { id, as: studentLogin(memberId), body: { couponCode } });
const coupon = (body: object) => call<{ id: string }>("POST", "/courses/coupons", { body });
const watch = (lessonId: string, memberId: string) => call<VideoTicket>("GET", "/app/lessons/{id}/video", { id: lessonId, as: studentLogin(memberId) });

describe.skipIf(!url)("Courses on a real database", () => {
  beforeAll(async () => {
    process.env.FORGE_DATABASE_URL = url;
    process.env.FORGE_APP_SECRET = "a".repeat(43);
    Object.assign(process.env, { FORGE_R2_ACCOUNT_ID: "c".repeat(32), FORGE_MEDIA_BUCKET: "forge", FORGE_R2_ACCESS_KEY_ID: "k".repeat(32), FORGE_R2_SECRET_ACCESS_KEY: "s".repeat(64) });
    vi.stubGlobal("fetch", fakeFetch);
    for (const branch of [B, OTHER]) await sql("INSERT INTO forge.branches VALUES ($1,$2,'Asia/Kolkata','INR','IN',4,false,1,now())", [branch, `B Elite ${branch}`]);
    await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,'Asha','owner','active',false,0,'x',1,now())", [`u_${run}`, `${run}@example.com`]);
    await call("PUT", "/integrations/providers/{category}", {
      params: { category: "payment" },
      body: { provider: "razorpay", enabled: true, secret: SECRET, keyId: "rzp_test_abcdefgh1234", keySecret: "Jk3Lm9Qa7Zx2Cv5Bn8Mq", config: { studentPay: true, autopay: false } },
    });
  });
  beforeEach(() => links.clear());

  it("stores only encrypted pieces and an encrypted key", async () => {
    const film = await video("secret choreography");
    const stored = [...bucket].filter(([k]) => k.includes(film.videoId)).map(([, v]) => new TextDecoder("latin1").decode(v)).join("");
    expect(stored).not.toContain("choreography");
    const [row] = await sql<{ key_ciphertext: string }>("SELECT key_ciphertext FROM forge.course_videos WHERE id=$1", [film.videoId]);
    expect(row!.key_ciphertext).not.toContain(film.key);
  });

  it("does not accept a video with a missing or shortened piece", async () => {
    const film = await video();
    await expect(film.finish([...film.pieces, [16000, 500]])).rejects.toThrow(/did not arrive/);
    await expect(film.finish([film.pieces[0], [8000, film.pieces[1]![1] - 1]])).rejects.toThrow(/did not arrive/);
    await film.finish();
  });

  it("publishes only a course with a video, and hides drafts from students", async () => {
    const memberId = await student();
    const { id } = await call<{ id: string }>("POST", "/courses", { body: { title: "Empty", priceMinor: 0 } });
    await expect(call("PATCH", "/courses/{id}", { id, version: 1, body: { status: "published" } })).rejects.toThrow(/at least one lesson/);
    const draft = await course({}, false);
    expect((await sync(memberId)).courses.map((c) => c.id)).not.toContain(draft.id);
    await expect(buy(draft.id, memberId)).rejects.toThrow(/not on sale/);
  });

  it("sells a course: nothing is owed before paying, then invoice, payment and access together", async () => {
    const memberId = await student();
    const c = await course({ accessDays: 90 });
    await expect(watch(c.lessonId, memberId)).rejects.toThrow(/don't have/);
    const { url: page } = await buy(c.id, memberId);
    expect(page).toMatch(/^https:\/\/rzp\.io/);
    expect((await sync(memberId)).me).toMatchObject({ invoices: [], courses: { owned: [], waiting: [c.id] } });
    // Asking again shows the same page.
    expect((await buy(c.id, memberId)).url).toBe(page);
    expect((await pay(newestLink()))!.matched).toBe(true);
    const { me } = await sync(memberId);
    expect(me.courses.waiting).toEqual([]);
    expect(me.courses.owned).toHaveLength(1);
    expect(Date.parse(me.courses.owned[0]!.endsAt!) - Date.now()).toBeGreaterThan(89 * 86_400_000);
    expect(me.invoices).toMatchObject([{ status: "paid", dueMinor: 0, totalMinor: 100000, course: true }]);
    expect(me.payments).toHaveLength(1);
    expect(await buy(c.id, memberId)).toEqual({ owned: true });

    const ticket = await watch(c.lessonId, memberId);
    const sealed = new Uint8Array(await (await fakeFetch(ticket.urls[1]!)).arrayBuffer());
    const opened = await openPiece(await importKey(fromBase64(ticket.key), "decrypt"), ticket.videoId, 1, sealed);
    expect(new TextDecoder().decode(opened)).toBe("moof mdat of a dance lesson two");
  });

  it("finds a payment whose message never arrived", async () => {
    const memberId = await student();
    const c = await course();
    await buy(c.id, memberId);
    const check = () => call("POST", "/app/courses/{id}/check", { id: c.id, as: studentLogin(memberId) });
    expect(await check()).toEqual({ owned: false });
    await pay(newestLink(), false);
    expect(await check()).toEqual({ owned: true });
  });

  it("does not make a second page when the first was paid but not yet known", async () => {
    const memberId = await student();
    const c = await course();
    await coupon({ code: `late${run}`, percentOff: 10 });
    await buy(c.id, memberId);
    await pay(newestLink(), false);
    expect(await buy(c.id, memberId, `late${run}`)).toEqual({ owned: true });
    expect(links.size).toBe(1);
  });

  it("keeps the money as credit when a course is paid twice", async () => {
    const memberId = await student();
    const c = await course();
    await buy(c.id, memberId);
    await sql("INSERT INTO forge.course_access (course_id,member_id,branch_id) VALUES ($1,$2,$3)", [c.id, memberId, B]);
    await pay(newestLink());
    const { me } = await sync(memberId);
    expect(me.payments).toHaveLength(1);
    expect(me.invoices).toEqual([]);
    expect(await sql("SELECT kind FROM forge.staff_notifications WHERE member_id=$1 AND kind='refund'", [memberId])).toHaveLength(1);
  });

  it("applies coupons, once per student, up to their limit, and opens a fully discounted course at once", async () => {
    const [a, b, d] = [await student(), await student(), await student()];
    const c = await course();
    const half = `HALF${run}`.toUpperCase();
    await coupon({ code: half, percentOff: 50, maxUses: 1 });
    expect(await call("POST", "/app/courses/{id}/price", { id: c.id, as: studentLogin(a), body: { couponCode: ` ${half.toLowerCase()} ` } })).toMatchObject({ listMinor: 100000, totalMinor: 50000 });
    await buy(c.id, a, half);
    expect(newestLink().amount).toBe(50000);
    // The open page holds the only use.
    await expect(buy(c.id, b, half)).rejects.toThrow(/used up/);
    await pay(newestLink());
    const second = await course();
    await expect(buy(second.id, a, half)).rejects.toThrow(/already used/);

    await coupon({ code: `free${run}`, percentOff: 100, courseId: c.id });
    await expect(buy(second.id, d, `free${run}`)).rejects.toThrow(/another course/);
    expect(await buy(c.id, d, `free${run}`)).toEqual({ owned: true });
    await coupon({ code: `old${run}`, amountOffMinor: 500, startsAt: "2020-01-01T00:00:00Z", endsAt: "2020-02-01T00:00:00Z" });
    await expect(buy(c.id, b, `old${run}`)).rejects.toThrow(/expired/);
    await expect(coupon({ code: `both${run}`, percentOff: 5, amountOffMinor: 5 })).rejects.toThrow(/either/);
    await expect(coupon({ code: half, percentOff: 5 })).rejects.toThrow(/already have/);
  });

  it("lets only one of two students take the last use at the same moment", async () => {
    const [a, b] = [await student(), await student()];
    const c = await course();
    await coupon({ code: `one${run}`, percentOff: 100, maxUses: 1 });
    const results = await Promise.allSettled([buy(c.id, a, `one${run}`), buy(c.id, b, `one${run}`)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("gives a course at the desk, free or on an invoice, and takes it away", async () => {
    const [a, b] = [await student(), await student()];
    const c = await course();
    const give = (memberId: string, how: string) => call<{ amountMinor: number; invoiceId: string | null }>("POST", "/courses/{id}/students", { id: c.id, body: { memberId, how } });
    expect(await give(a, "free")).toMatchObject({ amountMinor: 0, invoiceId: null });
    expect((await give(b, "invoice")).amountMinor).toBe(100000);
    await expect(give(b, "free")).rejects.toThrow(/already has/);
    expect((await sync(b)).me.invoices).toMatchObject([{ status: "open", dueMinor: 100000, course: true }]);
    await watch(c.lessonId, b);
    const { items } = await call<{ items: { memberId: string; source: string }[] }>("GET", "/courses/{id}/students", { id: c.id });
    expect(items.map((i) => i.source).sort()).toEqual(["desk", "free"]);
    await call("POST", "/courses/{id}/students/{memberId}/remove", { params: { id: c.id, memberId: a } });
    await expect(watch(c.lessonId, a)).rejects.toThrow(/don't have/);
    await expect(call("DELETE", "/courses/{id}", { id: c.id })).rejects.toThrow(/Hide it/);
  });

  it("keeps a hidden course open for those who have it, ends timed access, and saves progress", async () => {
    const memberId = await student();
    const c = await course({ priceMinor: 0, accessDays: 5 });
    await buy(c.id, memberId);
    await call("PATCH", "/courses/{id}", { id: c.id, version: 2, body: { status: "draft" } });
    expect((await sync(memberId)).courses.find((x) => x.id === c.id)).toMatchObject({ onSale: false, lessons: [{ id: c.lessonId, seconds: 16 }] });
    for (let i = 0; i < 2; i++) await call("PUT", "/app/lessons/done", { as: studentLogin(memberId), body: { lessonIds: [c.lessonId, "les_unknown"] } });
    expect((await sync(memberId)).me.courses.done).toEqual([c.lessonId]);
    await sql("UPDATE forge.course_access SET ends_at=now()-interval '1 minute' WHERE member_id=$1", [memberId]);
    await expect(watch(c.lessonId, memberId)).rejects.toThrow(/don't have/);
    expect((await sync(memberId)).me.courses.owned).toEqual([]);
  });

  it("lets anyone watch a free lesson, but not across branches", async () => {
    const [here, elsewhere] = [await student(), await student(OTHER)];
    const c = await course();
    await call("PATCH", "/courses/lessons/{id}", { id: c.lessonId, version: 1, body: { preview: true } });
    expect((await watch(c.lessonId, here)).pieces).toHaveLength(2);
    const far = { ...studentLogin(elsewhere), branchId: OTHER };
    await expect(call("GET", "/app/lessons/{id}/video", { id: c.lessonId, as: far })).rejects.toThrow(/no longer/);
    await expect(call("GET", "/courses/{id}", { id: c.id, as: staff("owner", OTHER) })).rejects.toThrow(/not found/);
    await expect(call("GET", "/courses/videos/{id}", { id: c.videoId, as: staff("owner", OTHER) })).rejects.toThrow(/not found/);
    await expect(call("POST", "/courses/{id}/students", { id: c.id, body: { memberId: elsewhere, how: "free" } })).rejects.toThrow(/not found/i);
  });

  it("deletes the files of replaced videos, deleted lessons and deleted courses", async () => {
    const c = await course({}, false);
    const files = (videoId: string) => [...bucket.keys()].filter((k) => k.includes(videoId)).length;
    expect(files(c.videoId)).toBe(2);
    const next = await video();
    await next.finish();
    await call("PATCH", "/courses/lessons/{id}", { id: c.lessonId, version: 1, body: { videoId: next.videoId } });
    expect(files(c.videoId)).toBe(0);
    await expect(call("PATCH", "/courses/lessons/{id}", { id: c.lessonId, version: 1, body: { title: "Late" } })).rejects.toThrow();
    await call("DELETE", "/courses/{id}", { id: c.id });
    expect(files(next.videoId)).toBe(0);
    expect(await sql("SELECT 1 FROM forge.course_videos WHERE id=ANY($1::text[])", [[c.videoId, next.videoId]])).toEqual([]);
  });

  it("keeps the order staff choose", async () => {
    const c = await course();
    const { id: second } = await call<{ id: string }>("POST", "/courses/{id}/lessons", { id: c.id, body: { title: "Mudras" } });
    await call("PUT", "/courses/{id}/order", { id: c.id, body: { ids: [second, c.lessonId] } });
    expect((await call<{ lessons: { id: string }[] }>("GET", "/courses/{id}", { id: c.id })).lessons.map((l) => l.id)).toEqual([second, c.lessonId]);
    await expect(call("PUT", "/courses/{id}/order", { id: c.id, body: { ids: [second, "les_other"] } })).rejects.toThrow(/changed/);
  });
});
