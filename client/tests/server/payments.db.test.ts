// @vitest-environment node
/**
 * Payments against a real Postgres with every migration applied, as the restricted runtime role.
 * Runs when FORGE_TEST_DATABASE_URL is set (an empty throwaway database), otherwise it is skipped.
 */
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { Client } from "pg";
import type { Analytics } from "@/lib/analytics";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), throttle: async () => 1 }));

import { makeContext, type Context } from "@/server/api/context";
import { withDatabase } from "@/server/platform/postgres";
import { addDays, gymDay } from "@/server/domain/dates";
import { createPushKeys } from "@/server/platform/web-push";
import { runNotifications } from "@/server/features/notifications";
import type { Session } from "@/server/domain/access";

const url = process.env.FORGE_TEST_DATABASE_URL;
const SECRET = "Zq7vR2mK9xT4bN8cW3pL6sHd";
const KEY_SECRET = "Jk3Lm9Qa7Zx2Cv5Bn8Mq";
const run = Math.random().toString(36).slice(2, 8);
const B = `b_${run}`;
const today = gymDay("Asia/Kolkata");

const staff = (role = "owner", extra: Partial<Session> = {}): Session => ({
  id: "s", userId: `u_${role}_${run}`, role: role as Session["role"], branchId: B, branchName: "Main", displayName: role === "owner" ? "Asha" : "Ravi", email: "x@example.com",
  expiresAt: new Date(Date.now() + 1e6), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "", ...extra,
});

/** Calls one route the way the dispatcher does. */
async function call<T = Record<string, never>>(method: string, path: string, options: { body?: object; raw?: string; params?: Record<string, string>; query?: string; as?: Session | null; headers?: Record<string, string> } = {}): Promise<T> {
  const { routes } = await import("@/server/api/registry");
  const route = routes.find((r) => r.method === method && r.path === path)!;
  return withDatabase(async (db) => {
    const request = new NextRequest(`http://localhost/api/v1${path}${options.query ?? ""}`, {
      method, headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), "if-match": '"0"', ...options.headers },
      ...(method === "GET" ? {} : { body: options.raw ?? JSON.stringify(options.body ?? {}) }),
    });
    const context = makeContext(request, db, options.params ?? {}) as Context;
    context.session = options.as === undefined ? staff() : options.as;
    const result = await route.handler(context);
    return (result instanceof Response ? await result.json() : result) as T;
  });
}
/** Only the database's own scheduler may rebuild totals, so this goes in as the admin. */
const withAdmin = async (text: string) => { const c = new Client({ connectionString: url!.replace("forge_runtime@", "postgres@") }); await c.connect(); try { await c.query(text); } finally { await c.end(); } };
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));

/** A small Razorpay that remembers what it was asked. */
const gateway = {
  calls: [] as { method: string; path: string; body: Record<string, unknown> }[], things: new Map<string, Record<string, unknown>>(), pushes: [] as string[], n: 0, down: false,
};
function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const address = String(input);
  const json = (value: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } }));
  if (address.startsWith("https://fcm.googleapis.com/")) { gateway.pushes.push(address); return Promise.resolve(new Response(null, { status: address.endsWith("gone") ? 410 : 201 })); }
  if (!address.startsWith("https://api.razorpay.com/v1")) return Promise.reject(new Error(`Unexpected call to ${address}`));
  if (gateway.down) return Promise.reject(new Error("down"));
  const path = address.slice("https://api.razorpay.com/v1".length);
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  const method = init?.method ?? "GET";
  gateway.calls.push({ method, path, body });
  const make = (prefix: string, extra: object) => {
    const thing = { ...body, id: `${prefix}_${run}${++gateway.n}`, short_url: `https://rzp.io/rzp/${gateway.n}`, status: "created", ...extra };
    gateway.things.set(thing.id, thing);
    return json(thing);
  };
  if (path === "/payment_links") return make("plink", {});
  if (path === "/plans") return make("plan", {});
  if (path === "/subscriptions") return make("sub", { paid_count: 0 });
  if (path.startsWith("/invoices?")) return json({ items: gateway.things.get("invoices")?.items ?? [] });
  const [, , id, action] = path.split("/");
  const thing = gateway.things.get(id ?? "");
  if (!thing) return json({ items: [] });
  if (action === "cancel") {
    if (thing.status !== "created" && thing.status !== "active") return json({ error: { description: "Not allowed in this state" } }, 400);
    thing.status = "cancelled";
  }
  return json(thing);
}
const webhook = (event: string, payload: object, id = crypto.randomUUID(), at = Math.floor(Date.now() / 1000)) => {
  const raw = JSON.stringify({ event, payload, created_at: at });
  return call<{ accepted: boolean; duplicate: boolean; matched: boolean; paymentId: string | null }>("POST", "/webhooks/payments/{branchId}", {
    raw, params: { branchId: B }, as: null,
    headers: { "x-razorpay-signature": createHmac("sha256", SECRET).update(raw).digest("hex"), "x-razorpay-event-id": id },
  });
};
const payment = (amount: number, extra: object = {}) => ({ id: `pay_${run}${++gateway.n}`, amount, currency: "INR", status: "captured", method: "upi", fee: Math.round(amount * 0.0236), created_at: Math.floor(Date.now() / 1000), ...extra });

let phone = 9000000000;
async function enrol(startDate = today) {
  const result = await call<{ member: { id: string }; membership: { id: string; endDate: string }; invoice: { id: string } }>("POST", "/enrollments", {
    body: { member: { firstName: "Meera", lastName: "Nair", phone: `+91${++phone}`, email: `m${phone}@example.com` }, planVersionId: `pv_${run}`, startDate },
  });
  return { memberId: result.member.id, invoiceId: result.invoice.id, endDate: result.membership.endDate };
}
const invoiceStatus = async (id: string) => (await sql<{ status: string }>("SELECT status FROM forge.invoices WHERE id=$1", [id]))[0]!.status;
const door = async (memberId: string) => (await sql<{ allowed: boolean; code: string }>("SELECT allowed,code FROM forge.member_access_state WHERE member_id=$1", [memberId]))[0];
const notes = (memberId: string) => sql<{ kind: string; title: string; body: string }>("SELECT kind,title,body FROM forge.staff_notifications WHERE member_id=$1 ORDER BY created_at,id", [memberId]);
const cash = (memberId: string, amountMinor: number, extra: object = {}) => call<{ payment: { id: string } }>("POST", "/payments", {
  body: { memberId, amountMinor, currency: "INR", method: "cash", receivedByUserId: `u_reception_${run}`, ...extra },
});

describe.skipIf(!url)("Payments on a real database", () => {
  beforeAll(async () => {
    process.env.FORGE_DATABASE_URL = url;
    process.env.FORGE_APP_SECRET = "a".repeat(43);
    vi.stubGlobal("fetch", fakeFetch);
    await sql("INSERT INTO forge.branches VALUES ($1,'B Elite','Asia/Kolkata','INR','IN',4,false,1,now())", [B]);
    for (const role of ["owner", "reception"]) {
      await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,$3,$4,'active',false,0,'x',1,now())",
        [`u_${role}_${run}`, `${role}${run}@example.com`, role === "owner" ? "Asha" : "Ravi", role]);
    }
    await sql("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [`u_reception_${run}`, B]);
    await call("PUT", "/access/policy", { body: { enabled: true, feeBlockEnabled: true, feeOverdueDays: 0 } });
    await call("PUT", "/notifications/settings", { body: { staffPayments: true, studentPayments: true, dailySummary: false, dailySummaryTime: "00:00" } });
    await sql("INSERT INTO forge.plans VALUES ($1,$2,'Monthly','',true,1,now())", [`p_${run}`, B]);
    await sql("INSERT INTO forge.plan_versions VALUES ($1,$2,1,30,250000,'INR',true,10,'2020-01-01',now())", [`pv_${run}`, `p_${run}`]);
    await call("PUT", "/integrations/providers/{category}", {
      params: { category: "payment" },
      body: { provider: "razorpay", enabled: true, secret: SECRET, keyId: "rzp_test_abcdefgh1234", keySecret: KEY_SECRET, config: { studentPay: true, autopay: true } },
    });
  });
  beforeEach(() => { gateway.calls = []; gateway.pushes = []; gateway.down = false; gateway.things.delete("invoices"); });

  it("never shows or stores the keys in readable form", async () => {
    const shown = JSON.stringify(await call("GET", "/integrations/providers"));
    const stored = JSON.stringify(await sql("SELECT * FROM forge.provider_connectors WHERE branch_id=$1", [B]));
    for (const text of [shown, stored]) { expect(text).not.toContain(KEY_SECRET); expect(text).not.toContain(SECRET); }
    expect(shown).toContain("rzp_test_abcdefgh1234");
  });

  it("needs to know who took a desk payment and how", async () => {
    const { memberId } = await enrol();
    await expect(cash(memberId, 1000, { receivedByUserId: null })).rejects.toThrow(/who took/);
    await expect(cash(memberId, 1000, { method: null })).rejects.toThrow(/how the student paid/);
    await expect(cash(memberId, 1000, { receivedByUserId: "u_nobody" })).rejects.toThrow(/active staff member/);
    const { items } = await call<{ items: { name: string }[] }>("GET", "/payments/collectors");
    expect(items.map((i) => i.name)).toEqual(expect.arrayContaining(["Asha", "Ravi"]));
  });

  it("lifts the unpaid-fee block and tells staff and the student as soon as cash is recorded", async () => {
    const { memberId, invoiceId } = await enrol(addDays(today, -10));
    await sql("UPDATE forge.invoices SET due_date=$2::date-10 WHERE id=$1", [invoiceId, today]);
    await call("POST", "/access/members/{id}/check", { params: { id: memberId } });
    expect(await door(memberId)).toMatchObject({ allowed: false, code: "fee_overdue" });

    const keys = createPushKeys();
    const device = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${run}-${name}`, p256dh: keys.publicKey, auth: Buffer.alloc(16, 1).toString("base64url") });
    await sql("INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at,member_id) VALUES ($1,$2,'Meera','member','active',false,0,'x',1,now(),$3)", [`u_m_${run}`, `m${run}@example.com`, memberId]);
    await call("POST", "/push/subscriptions", { body: device("staff") });
    await call("POST", "/push/subscriptions", { body: device("gone"), as: staff("reception") });
    await call("POST", "/push/subscriptions", { body: device("student"), as: staff("member", { userId: `u_m_${run}`, memberId }) });

    await cash(memberId, 250000, { note: "Paid by her mother" });
    expect(await invoiceStatus(invoiceId)).toBe("paid");
    expect(await door(memberId)).toMatchObject({ allowed: true });
    expect(await notes(memberId)).toEqual([{ kind: "payment", title: "₹2,500 from Meera Nair", body: "Cash, taken by Ravi. Paid by her mother" }]);

    await withDatabase((db) => runNotifications(makeContext(new NextRequest("http://localhost/x"), db, {})));
    // Front desk cannot open reports, so only the super admin and the student are told.
    expect(gateway.pushes.map((p) => p.split("-").at(-1)).sort()).toEqual(["staff", "student"]);
    expect(await sql("SELECT 1 FROM forge.push_outbox o JOIN forge.push_subscriptions s ON s.id=o.subscription_id WHERE s.endpoint LIKE $1", [`%${run}%`])).toHaveLength(0);
  });

  it("makes one link per invoice, and settles it once however often Razorpay repeats itself", async () => {
    const { memberId, invoiceId } = await enrol();
    const link = await call<{ id: string; url: string; status: string }>("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId }, body: { sms: true } });
    const again = await call<{ id: string }>("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } });
    expect(again.id).toBe(link.id);
    const made = gateway.calls.filter((c) => c.path === "/payment_links");
    expect(made).toHaveLength(1);
    expect(made[0]!.body).toMatchObject({ amount: 250000, currency: "INR", reference_id: link.id, notify: { sms: true } });
    expect(link.id.length).toBeLessThanOrEqual(40);

    const paid = payment(250000);
    const entity = { ...[...gateway.things.values()].find((t) => t.reference_id === link.id), status: "paid" };
    const payload = { payment_link: { entity }, payment: { entity: paid } };
    const first = await webhook("payment_link.paid", payload, "evt_1" + run);
    expect(first).toMatchObject({ matched: true, duplicate: false });
    expect(await webhook("payment_link.paid", payload, "evt_1" + run)).toMatchObject({ duplicate: true });
    expect(await webhook("payment_link.paid", payload, "evt_2" + run)).toMatchObject({ paymentId: null });
    const saved = await sql("SELECT method,gateway_method,gateway_fee_minor::int AS fee,external_reference FROM forge.payments WHERE member_id=$1", [memberId]);
    expect(saved).toEqual([{ method: "razorpay", gateway_method: "upi", fee: 5900, external_reference: paid.id }]);
    expect(await invoiceStatus(invoiceId)).toBe("paid");
    expect((await notes(memberId)).map((n) => n.title)).toEqual(["₹2,500 from Meera Nair"]);
    await expect(call("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } })).rejects.toThrow(/Nothing is left/);
  });

  it("saves two copies of the same message arriving together only once", async () => {
    const { memberId, invoiceId } = await enrol();
    const link = await call<{ id: string }>("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } });
    const entity = { ...[...gateway.things.values()].find((t) => t.reference_id === link.id), status: "paid" };
    const payload = { payment_link: { entity }, payment: { entity: payment(250000) } };
    await Promise.all([1, 2, 3, 4].map((n) => webhook("payment_link.paid", payload, `evt_race${n}${run}`)));
    expect(await sql("SELECT id FROM forge.payments WHERE member_id=$1", [memberId])).toHaveLength(1);
  });

  it("refuses a message with a wrong signature", async () => {
    await expect(call("POST", "/webhooks/payments/{branchId}", { raw: '{"event":"payment_link.paid","payload":{}}', params: { branchId: B }, as: null, headers: { "x-razorpay-signature": "0".repeat(64) } })).rejects.toThrow(/authentication failed/);
  });

  it("closes the link when the fee is paid in cash, and finds a payment whose message was lost", async () => {
    const one = await enrol();
    const link = await call<{ id: string }>("POST", "/invoices/{id}/payment-link", { params: { id: one.invoiceId } });
    await cash(one.memberId, 250000);
    expect((await sql("SELECT status FROM forge.payment_links WHERE id=$1", [link.id]))[0]).toEqual({ status: "cancelled" });

    const two = await enrol();
    const lost = await call<{ id: string }>("POST", "/invoices/{id}/payment-link", { params: { id: two.invoiceId } });
    const thing = [...gateway.things.values()].find((t) => t.reference_id === lost.id)!;
    const paid = payment(250000);
    gateway.things.set(paid.id, paid);
    Object.assign(thing, { status: "paid", payments: [{ payment_id: paid.id, status: "captured" }] });
    expect(await call("POST", "/payment-links/{id}/check", { params: { id: lost.id } })).toMatchObject({ status: "paid" });
    expect(await invoiceStatus(two.invoiceId)).toBe("paid");
  });

  it("frees the invoice again when Razorpay cannot be reached", async () => {
    const { invoiceId } = await enrol();
    gateway.down = true;
    await expect(call("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } })).rejects.toThrow(/could not be reached/);
    gateway.down = false;
    expect(await call("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } })).toMatchObject({ status: "created" });
  });

  it("charges the unpaid enrolment first, then renews with each autopay charge", async () => {
    const { memberId, invoiceId, endDate } = await enrol();
    const auto = await call<{ id: string; url: string }>("POST", "/autopay", { body: { memberId } });
    expect(auto.url).toMatch(/^https:/);
    const asked = gateway.calls.find((c) => c.path === "/subscriptions")!.body;
    expect(asked).toMatchObject({ total_count: 120, notes: { forge_ref: auto.id } });
    expect(asked).not.toHaveProperty("start_at");
    expect(gateway.calls.find((c) => c.path === "/plans")!.body).toMatchObject({ period: "monthly", interval: 1, item: { amount: 250000 } });

    const sub = [...gateway.things.values()].find((t) => (t.notes as { forge_ref?: string } | undefined)?.forge_ref === auto.id)!;
    const now = Math.floor(Date.now() / 1000);
    const entity = { ...sub, status: "active", paid_count: 1, current_end: now + 31 * 86400, charge_at: now + 31 * 86400 };
    await webhook("subscription.charged", { subscription: { entity }, payment: { entity: payment(250000) } }, undefined, now);
    expect(await invoiceStatus(invoiceId)).toBe("paid");
    expect(await sql("SELECT id FROM forge.memberships WHERE member_id=$1", [memberId])).toHaveLength(1);

    // An older message must not undo a newer one.
    await webhook("subscription.pending", { subscription: { entity: { ...entity, status: "pending" } } }, undefined, now - 60);
    expect((await sql("SELECT status FROM forge.autopay_mandates WHERE id=$1", [auto.id]))[0]).toEqual({ status: "active" });

    // The plan is archived meanwhile: autopay keeps what the student agreed to.
    await sql("UPDATE forge.plans SET active=false WHERE id=$1", [`p_${run}`]);
    const cycleEnd = now + 70 * 86400;
    await webhook("subscription.charged", { subscription: { entity: { ...entity, paid_count: 2, current_end: cycleEnd } }, payment: { entity: payment(250000) } }, undefined, now + 1);
    await sql("UPDATE forge.plans SET active=true WHERE id=$1", [`p_${run}`]);
    const terms = await sql<{ start: string; end: string; status: string }>(`SELECT s.start_date AS start,s.end_date AS end,i.status FROM forge.memberships s JOIN forge.invoices i ON i.membership_id=s.id WHERE s.member_id=$1 ORDER BY s.start_date`, [memberId]);
    expect(terms[1]).toEqual({ start: addDays(endDate, 1), end: gymDay("Asia/Kolkata", new Date(cycleEnd * 1000)), status: "paid" });

    // Already renewed: the money is kept as credit and staff are told.
    await webhook("subscription.charged", { subscription: { entity: { ...entity, paid_count: 3 } }, payment: { entity: payment(250000) } }, undefined, now + 2);
    expect(await sql("SELECT id FROM forge.memberships WHERE member_id=$1", [memberId])).toHaveLength(2);
    expect((await notes(memberId)).map((n) => n.title)).toContain("Check the autopay payment from Meera Nair");

    await expect(call("POST", "/autopay", { body: { memberId } })).rejects.toThrow(/already set up/);
    sub.status = "active";
    const live = await sql<{ id: string }>("SELECT id FROM forge.memberships WHERE member_id=$1 AND status='active'", [memberId]);
    await call("POST", "/memberships/{id}/cancel", { params: { id: live[0]!.id } });
    expect((await sql("SELECT status FROM forge.autopay_mandates WHERE id=$1", [auto.id]))[0]).toEqual({ status: "cancelled" });
  });

  it("waits until the paid enrolment ends before the first autopay charge", async () => {
    const { memberId, endDate } = await enrol();
    await cash(memberId, 250000);
    await call("POST", "/autopay", { body: { memberId } });
    const startAt = Number(gateway.calls.find((c) => c.path === "/subscriptions")!.body.start_at);
    expect(gymDay("Asia/Kolkata", new Date(startAt * 1000))).toBe(endDate);
  });

  it("writes one nightly summary with what came in, what went out and what is left", async () => {
    await sql("INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at) VALUES ($1,$2,'Rent',100000,'INR',$3,'Owner','x',now()-interval '2 minutes')", [`e_${run}`, B, today]);
    const item = await call<{ id: string }>("POST", "/inventory", { body: { name: "Ankle bells", category: "Costume", unit: "pair", reorderThreshold: 1, supplier: "Shop", unitCostMinor: 5000 } });
    await call("POST", "/inventory/{id}/movements", { params: { id: item.id }, body: { delta: 4, reason: "received" } });
    // Everything above happened "just now"; the summary covers up to a minute ago.
    const at = "now()+interval '2 minutes'";
    await call("PUT", "/notifications/settings", { headers: { "if-match": '"1"' }, body: { staffPayments: true, studentPayments: true, dailySummary: true, dailySummaryTime: "00:00" } });
    await sql(`SELECT forge.create_daily_summaries(${at})`);
    await sql(`SELECT forge.create_daily_summaries(${at}+interval '5 minutes')`);
    const list = await call<{ items: { branchId: string; kind: string; id: string; title: string }[] }>("GET", "/notifications", { query: "?kind=daily_summary" });
    const summaries = list.items.filter((i) => i.kind === "daily_summary" && i.branchId === B);
    expect(summaries).toHaveLength(1);
    const { data } = await call<{ data: Record<string, unknown> }>("GET", "/notifications/{id}", { params: { id: summaries[0]!.id } });
    const [totals] = await sql<{ paid: number; fees: number }>("SELECT sum(amount_minor)::float8 AS paid,sum(coalesce(gateway_fee_minor,0))::float8 AS fees FROM forge.payments WHERE branch_id=$1", [B]);
    expect(data).toMatchObject({ collectedMinor: totals!.paid, gatewayFeesMinor: totals!.fees, expensesMinor: 100000, stockMinor: 20000, netMinor: totals!.paid - totals!.fees - 120000 });
    expect(data.byPerson).toEqual([expect.objectContaining({ name: "Ravi" })]);
    expect((data.payments as unknown[]).length).toBe(data.paymentCount);
  });

  it("adds the day up for the analytics page", async () => {
    await withAdmin(`SELECT forge.refresh_analytics('${B}',(now() AT TIME ZONE 'Asia/Kolkata')::date-40,(now() AT TIME ZONE 'Asia/Kolkata')::date)`);
    for (const period of ["30d", "90d", "12m"]) {
      const view = await call<Analytics>("GET", "/insights/analytics", { query: `?period=${period}` });
      const [real] = await sql<{ paid: number }>("SELECT sum(amount_minor)::float8 AS paid FROM forge.payments WHERE branch_id=$1", [B]);
      expect(view.totals).toMatchObject({ collected: real!.paid, spent: 120000, leads: 0 });
      expect(view.series.reduce((sum, s) => sum + s.collected, 0)).toBe(real!.paid);
      expect(view.byStyle).toEqual([{ name: "No batch", amount: real!.paid }]);
      expect(view.overdue!.amount).toBe(0);
    }
    const hidden = await call<Analytics>("GET", "/insights/analytics", { as: staff("manager", { permissions: ["reports.view"] }) });
    expect(JSON.stringify([hidden.totals?.collected, hidden.byBatch, hidden.overdue])).toBe("[0,[],null]");
  });

  it("will not delete a student who can still be charged, and forgets the name afterwards", async () => {
    const { memberId, invoiceId } = await enrol();
    const { forgetStudent } = await import("@/server/features/student-app-shared");
    const forget = () => withDatabase((db) => { const c = makeContext(new NextRequest("http://localhost/x"), db, {}); c.session = staff(); return forgetStudent(c, B, memberId); });
    const link = await call<{ id: string }>("POST", "/invoices/{id}/payment-link", { params: { id: invoiceId } });
    await expect(forget()).rejects.toThrow(/payment link/);
    await call("POST", "/payment-links/{id}/cancel", { params: { id: link.id } });
    await cash(memberId, 250000);
    await sql("UPDATE forge.staff_notifications SET data=jsonb_build_object('payments',jsonb_build_array(jsonb_build_object('memberId',$2::text,'memberName','Meera Nair','amountMinor',5))) WHERE branch_id=$1 AND kind='daily_summary'", [B, memberId]);
    await forget();
    const left = JSON.stringify(await sql("SELECT * FROM forge.staff_notifications WHERE branch_id=$1", [B]));
    expect(left).not.toContain(memberId);
    expect(left).toContain("Removed student");
  });

  it("gives the student app its payments, autopay and what can be paid online", async () => {
    const { memberId, invoiceId } = await enrol();
    const me = staff("member", { memberId, userId: `u_app_${run}` });
    expect(await call("POST", "/app/pay", { body: { invoiceId }, as: me })).toEqual({ url: expect.stringMatching(/^https:/) });
    const other = await enrol();
    await expect(call("POST", "/app/pay", { body: { invoiceId: other.invoiceId }, as: me })).rejects.toThrow(/not found/);
    await call("POST", "/app/autopay", { as: me });
    const sync = await call<{ me: { data: Record<string, unknown> } }>("GET", "/app/sync", { as: me });
    expect(sync.me.data).toMatchObject({ online: { pay: true, autopay: true }, autopay: { status: "created", amountMinor: 250000 }, payments: [] });
    await call("POST", "/app/autopay/cancel", { as: me });
    expect(await sql("SELECT status FROM forge.autopay_mandates WHERE member_id=$1", [memberId])).toEqual([{ status: "cancelled" }]);
  });
});
