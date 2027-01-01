import "server-only";
import { desk } from "../domain/access";
import { addDays, branchLocalToUtc, gymDay } from "../domain/dates";
import { queryKeys, limit, json, optional, string, boolean as bool } from "../api/input";
import { conflict, missing, Problem } from "../api/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { id } from "../platform/crypto";
import { decryptProviderSecret } from "../platform/provider-crypto";
import {
  chargePeriod, forgeReference, razorpay, RazorpayError, type RazorpayKeys, type RazorpayLink, type RazorpayPayment, type RazorpaySubscription,
} from "../platform/razorpay";
import type { Session } from "../domain/access";
import { audit } from "../services/audit";
import { recordPayment, refreshAccessAfterPayment } from "./billing";
import { branch, branchProjection, type Branch } from "./branches";
import { throttle } from "./identity/credentials";
import { createMembership, reconcileMember } from "./memberships";
import { notifyStaff } from "./notifications";
import { student } from "./student-app-shared";

/*
 * Online payments with Razorpay.
 *
 * Payment link: one invoice, one amount, one payment. Autopay: the student approves once and Razorpay
 * charges each period; every charge renews the enrolment. Razorpay tells Forge about both through a
 * signed webhook, and "Check now" asks Razorpay directly, so a missed message can always be recovered.
 *
 * A row is saved before Razorpay is called and Razorpay gets its id, so nothing can be paid that Forge
 * does not know about. Settling is safe to repeat: Razorpay's payment id can be saved only once.
 */
export const PROVIDER = "razorpay";
const LINK_DAYS = 7;
/** A row still "creating" after this long was left by a request that died. */
const STALE_CREATING = "2 minutes";
const LIVE = ["creating", "created", "active", "pending", "halted", "paused"];

interface Gateway { keys: RazorpayKeys; studentPay: boolean; autopay: boolean }

export async function gateway(context: Context, branchId: string, options: { evenIfOff?: boolean } = {}): Promise<Gateway> {
  const row = await context.db.one<{ provider: string; enabled: boolean; keyId: string | null; secret: string | null; config: Record<string, unknown> | null }>(`
    SELECT provider,enabled,key_id AS "keyId",key_secret_ciphertext AS secret,config_json AS config
    FROM forge.provider_connectors WHERE branch_id=$1 AND category='payment'
  `, [branchId]);
  if (row?.provider !== PROVIDER || !row.keyId || !row.secret || !(row.enabled || options.evenIfOff)) {
    conflict("Online payments are not turned on for this branch.", "online-payments-off");
  }
  return {
    keys: { keyId: row.keyId, keySecret: decryptProviderSecret(row.secret, `provider:${branchId}:payment-key`) },
    studentPay: row.config?.studentPay === true, autopay: row.config?.autopay === true,
  };
}

/** What Razorpay does in Forge is recorded under its own name, not a staff member's. */
export async function asGateway<T>(context: Context, b: Branch, run: () => Promise<T>): Promise<T> {
  const session = context.session;
  const cached = context.branchCache;
  context.session = {
    id: "system", userId: `webhook:${PROVIDER}`, role: "system" as Session["role"], branchId: b.id, branchName: b.name, displayName: "Razorpay", email: "",
    expiresAt: new Date(Date.now() + 60_000), mustChangePassword: false, memberId: null, trainerId: null, authUserId: "", authSessionId: "", sectionAccess: null,
  };
  context.branchCache = b;
  try {
    return await run();
  } finally {
    context.session = session;
    context.branchCache = cached;
  }
}

// ---------- Settling a payment ----------

export interface Settled { paymentId: string; memberId: string }

/** Saves a captured payment once. Returns null when it was already saved. Call it inside a transaction. */
export async function settle(context: Context, b: Branch, memberId: string, payment: RazorpayPayment, prepare: () => Promise<string | null>, note: string): Promise<Settled | null> {
  // The student row is the queue: two messages about the same payment are handled one after the other.
  await context.db.rows("SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=$2 FOR UPDATE", [memberId, b.id]);
  const saved = await context.db.one("SELECT 1 FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=$3", [b.id, PROVIDER, payment.id]);
  if (saved) return null;
  const firstInvoiceId = await prepare();
  const result = await recordPayment(context, {
    memberId, amountMinor: payment.amount, currency: payment.currency.toUpperCase(), method: PROVIDER,
    receivedAt: payment.created_at ? new Date(payment.created_at * 1000) : new Date(), externalReference: payment.id, firstInvoiceId, note,
    gatewayMethod: payment.method?.slice(0, 24) ?? null, gatewayFeeMinor: payment.fee ?? null,
  });
  return { paymentId: result.payment.id, memberId };
}

export const isCaptured = (payment: RazorpayPayment | null | undefined): payment is RazorpayPayment =>
  Boolean(payment && typeof payment.id === "string" && payment.status === "captured" && Number.isSafeInteger(payment.amount) && payment.amount > 0 && typeof payment.currency === "string");

// ---------- Payment links ----------

interface LinkRow {
  id: string; branchId: string; memberId: string; invoiceId: string; providerRef: string | null; shortUrl: string | null;
  amountMinor: number; currency: string; status: string; expiresAt: Date; paymentId: string | null; createdAt: Date;
}
const linkFields = `l.id,l.branch_id AS "branchId",l.member_id AS "memberId",l.invoice_id AS "invoiceId",l.provider_ref AS "providerRef",l.short_url AS "shortUrl",
  l.amount_minor::float8 AS "amountMinor",l.currency,l.status,l.expires_at AS "expiresAt",l.payment_id AS "paymentId",l.created_at AS "createdAt"`;
const publicLink = (l: LinkRow) => ({
  id: l.id, memberId: l.memberId, invoiceId: l.invoiceId, url: l.status === "created" ? l.shortUrl : null, amountMinor: l.amountMinor,
  currency: l.currency, status: l.status, expiresAt: l.expiresAt, paymentId: l.paymentId, createdAt: l.createdAt,
});

/** Brings our copy of a link up to date with Razorpay's, and saves the payment when it was paid. */
async function applyLink(context: Context, b: Branch, linkId: string, remote: Pick<RazorpayLink, "id" | "status">, payment: RazorpayPayment | null): Promise<Settled | null> {
  return asGateway(context, b, () => context.db.transaction(async () => {
    const link = await context.db.one<LinkRow>(`SELECT ${linkFields} FROM forge.payment_links l WHERE l.id=$1 AND l.branch_id=$2`, [linkId, b.id]);
    if (!link || (link.providerRef && link.providerRef !== remote.id)) return null;
    if (isCaptured(payment)) {
      const settled = await settle(context, b, link.memberId, payment, async () => link.invoiceId, "Payment link");
      if (settled) {
        await context.db.rows("UPDATE forge.payment_links SET status='paid',payment_id=$2,provider_ref=$3,updated_at=now() WHERE id=$1", [link.id, settled.paymentId, remote.id]);
      }
      return settled;
    }
    if (["cancelled", "expired"].includes(remote.status)) {
      await context.db.rows("UPDATE forge.payment_links SET status=$2,updated_at=now() WHERE id=$1 AND status IN ('creating','created')", [link.id, remote.status]);
    }
    return null;
  }));
}

/** Asks Razorpay how a link stands. */
async function refreshLink(context: Context, b: Branch, keys: RazorpayKeys, link: LinkRow): Promise<Settled | null> {
  if (!link.providerRef) return null;
  const remote = await razorpay<RazorpayLink>(keys, "GET", `/payment_links/${encodeURIComponent(link.providerRef)}`);
  const paid = [remote.payments ?? []].flat().find((p) => p.status === "captured");
  const payment = remote.status === "paid" && paid ? await razorpay<RazorpayPayment>(keys, "GET", `/payments/${encodeURIComponent(paid.payment_id)}`) : null;
  return applyLink(context, b, link.id, remote, payment);
}

/** Closes a link at Razorpay. If it was paid in the meantime the payment is saved instead. */
async function closeLink(context: Context, b: Branch, keys: RazorpayKeys, link: LinkRow): Promise<Settled | null> {
  if (!link.providerRef) {
    await context.db.rows("UPDATE forge.payment_links SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [link.id]);
    return null;
  }
  try {
    const remote = await razorpay<RazorpayLink>(keys, "POST", `/payment_links/${encodeURIComponent(link.providerRef)}/cancel`);
    return await applyLink(context, b, link.id, remote, null);
  } catch (error) {
    // 400: it is already paid, cancelled or expired. Find out which.
    if (!(error instanceof RazorpayError) || error.upstreamStatus !== 400) throw error;
    return refreshLink(context, b, keys, link);
  }
}

/** Phone and email are passed on only when Razorpay would accept them. */
export function customer(m: { name: string; phone: string | null; email: string | null }) {
  const contact = m.phone?.replace(/[\s()-]/g, "");
  return {
    name: m.name.slice(0, 50),
    ...(contact && /^\+?\d{8,14}$/.test(contact) ? { contact } : {}),
    ...(m.email && m.email.length <= 64 ? { email: m.email } : {}),
  };
}

async function openLink(context: Context, invoiceId: string): Promise<LinkRow | undefined> {
  return context.db.one<LinkRow>(`SELECT ${linkFields} FROM forge.payment_links l WHERE l.invoice_id=$1 AND l.branch_id=$2 AND l.status IN ('creating','created')`,
    [invoiceId, identify(context).branchId]);
}

/** The link for what is left to pay on an invoice: the open one when it still fits, otherwise a new one. */
async function linkForInvoice(context: Context, b: Branch, keys: RazorpayKeys, invoiceId: string, options: { memberId?: string; sms: boolean }): Promise<LinkRow> {
  const a = identify(context);
  const target = await context.db.one<{ number: string; memberId: string; currency: string; status: string; dueMinor: number; name: string; phone: string | null; email: string | null }>(`
    SELECT i.number,i.member_id AS "memberId",i.currency,i.status,trim(m.first_name||' '||m.last_name) AS name,m.phone,m.email,
      (i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0))::float8 AS "dueMinor"
    FROM forge.invoices i JOIN forge.members m ON m.id=i.member_id AND m.status<>'anonymized'
    WHERE i.id=$1 AND i.branch_id=$2 AND ($3::text IS NULL OR i.member_id=$3)
  `, [invoiceId, b.id, options.memberId ?? null]);
  if (!target) missing("Invoice not found.");
  if (!["open", "partially_paid"].includes(target.status) || target.dueMinor <= 0) conflict("Nothing is left to pay on this invoice.", "invoice-settled");

  const existing = await openLink(context, invoiceId);
  if (existing) {
    const usable = existing.status === "created" && existing.amountMinor === target.dueMinor && new Date(existing.expiresAt).getTime() > Date.now() + 5 * 60_000;
    if (usable) return existing;
    if (existing.status === "creating" && new Date(existing.createdAt).getTime() > Date.now() - 2 * 60_000) conflict("The payment link is being made. Try again in a moment.", "link-in-progress");
    const settled = await closeLink(context, b, keys, existing);
    if (settled) {
      await refreshAccessAfterPayment(context, b, settled.memberId);
      conflict("This invoice has just been paid online.", "invoice-settled");
    }
  }

  const linkId = id("plk");
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  const inserted = await context.db.one(`
    INSERT INTO forge.payment_links (id,branch_id,member_id,invoice_id,provider,amount_minor,currency,expires_at,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (invoice_id) WHERE status IN ('creating','created') DO NOTHING RETURNING id
  `, [linkId, b.id, target.memberId, invoiceId, PROVIDER, target.dueMinor, target.currency, expiresAt, a.userId]);
  if (!inserted) conflict("The payment link is being made. Try again in a moment.", "link-in-progress");
  const person = customer(target);
  let remote: RazorpayLink;
  try {
    remote = await razorpay<RazorpayLink>(keys, "POST", "/payment_links", {
      amount: target.dueMinor, currency: target.currency, reference_id: linkId, description: `${b.name}: invoice ${target.number}`.slice(0, 200),
      expire_by: Math.floor(expiresAt.getTime() / 1000), customer: person, notify: { sms: options.sms && "contact" in person, email: false },
      reminder_enable: options.sms, notes: { forge_ref: linkId, invoice: target.number },
    });
  } catch (error) {
    await context.db.rows("UPDATE forge.payment_links SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [linkId]);
    throw error;
  }
  const url = safeUrl(remote.short_url);
  const link = await context.db.one<LinkRow>(`
    UPDATE forge.payment_links l SET status=CASE WHEN status='creating' THEN 'created' ELSE status END,provider_ref=$2,short_url=$3,updated_at=now()
    WHERE l.id=$1 RETURNING ${linkFields}
  `, [linkId, remote.id, url]);
  await audit(context, "payment_link.created", "payment_link", linkId, { invoiceNumber: target.number, amountMinor: target.dueMinor });
  return link!;
}

/** Links are opened by students, so only an https address is ever stored. */
export function safeUrl(value: string | undefined): string {
  if (!value || value.length > 300 || !/^https:\/\/[^\s"'<>]+$/.test(value)) throw new RazorpayError(200, "Razorpay did not return a payment address. Try again.");
  return value;
}

async function createLink(context: Context) {
  await throttle(context, "payment-link", identify(context).userId, 10, "global");
  const body = await json(context, 1_024);
  const sms = body.sms === undefined ? false : bool(body.sms, "sms");
  const b = await branch(context);
  const { keys } = await gateway(context, b.id);
  const link = await linkForInvoice(context, b, keys, context.params.id ?? "", { sms });
  return created(context, "/payment-links", publicLink(link));
}

async function listLinks(context: Context) {
  queryKeys(context, ["cursor", "limit", "invoiceId", "status"]);
  const a = identify(context);
  const pageSize = limit(context, 25);
  const invoiceId = optional(context.query.get("invoiceId"), "invoiceId", 64);
  const status = optional(context.query.get("status"), "status", 12);
  const filter = `payment-links:${invoiceId ?? ""}:${status ?? ""}`;
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<LinkRow & { memberName: string; memberCode: string; invoiceNumber: string }>(`
    SELECT ${linkFields},trim(m.first_name||' '||m.last_name) AS "memberName",m.member_code AS "memberCode",i.number AS "invoiceNumber"
    FROM forge.payment_links l JOIN forge.members m ON m.id=l.member_id JOIN forge.invoices i ON i.id=l.invoice_id
    WHERE l.branch_id=$1 AND ($2::text IS NULL OR l.invoice_id=$2) AND ($3::text IS NULL OR l.status=$3)
      AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds',l.created_at),l.id)<($4::timestamptz,$5::text))
    ORDER BY date_trunc('milliseconds',l.created_at) DESC,l.id DESC LIMIT $6
  `, [a.branchId, invoiceId, status, cursor?.createdAt ?? null, cursor?.id ?? null, pageSize + 1]);
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: new Date(row.createdAt).toISOString(), id: row.id }));
  return { ...page, items: page.items.map((row) => ({ ...publicLink(row), memberName: row.memberName, memberCode: row.memberCode, invoiceNumber: row.invoiceNumber })) };
}

async function ownLink(context: Context): Promise<LinkRow> {
  const link = await context.db.one<LinkRow>(`SELECT ${linkFields} FROM forge.payment_links l WHERE l.id=$1 AND l.branch_id=$2`, [context.params.id, identify(context).branchId]);
  if (!link) missing("Payment link not found.");
  return link;
}

const updateLink = (action: typeof refreshLink | typeof closeLink, name: string) => async (context: Context) => {
  await throttle(context, "payment-link", identify(context).userId, 10, "global");
  const b = await branch(context);
  const link = await ownLink(context);
  const { keys } = await gateway(context, b.id, { evenIfOff: true });
  const settled = await action(context, b, keys, link);
  if (settled) await refreshAccessAfterPayment(context, b, settled.memberId);
  const now = await ownLink(context);
  if (now.status !== link.status) await audit(context, `payment_link.${name}`, "payment_link", link.id, { from: link.status, to: now.status });
  return publicLink(now);
};

/** Closes links whose amount is no longer owed, for example after the student paid in cash. */
export async function closeStaleLinksBestEffort(context: Context, branchId: string, memberId: string): Promise<void> {
  try {
    const stale = await context.db.rows<LinkRow>(`
      SELECT ${linkFields} FROM forge.payment_links l JOIN forge.invoices i ON i.id=l.invoice_id
      WHERE l.member_id=$1 AND l.branch_id=$2 AND l.status='created' AND (i.status IN ('paid','void') OR l.amount_minor<>
        i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0)) LIMIT 5
    `, [memberId, branchId]);
    if (!stale.length) return;
    const b = await loadBranch(context, branchId);
    const { keys } = await gateway(context, branchId, { evenIfOff: true });
    for (const link of stale) await closeLink(context, b, keys, link);
  } catch {
    // The link also expires by itself, and a second payment would be kept as the student's credit.
  }
}

export async function loadBranch(context: Context, branchId: string): Promise<Branch> {
  if (context.branchCache?.id === branchId) return context.branchCache;
  const b = await context.db.one<Branch>(`SELECT ${branchProjection} FROM forge.branches b WHERE b.id=$1`, [branchId]);
  if (!b) missing("Branch not found.");
  return b;
}

// ---------- Autopay ----------

interface MandateRow {
  id: string; branchId: string; memberId: string; planVersionId: string; planName: string; providerRef: string | null; shortUrl: string | null;
  amountMinor: number; currency: string; status: string; nextChargeAt: Date | null; paidCount: number; lastEventAt: Date | null; lastError: string | null; createdAt: Date;
}
const mandateFields = `a.id,a.branch_id AS "branchId",a.member_id AS "memberId",a.plan_version_id AS "planVersionId",p.name AS "planName",a.provider_ref AS "providerRef",
  a.short_url AS "shortUrl",a.amount_minor::float8 AS "amountMinor",a.currency,a.status,a.next_charge_at AS "nextChargeAt",a.paid_count AS "paidCount",
  a.last_event_at AS "lastEventAt",a.last_error AS "lastError",a.created_at AS "createdAt"`;
const mandateFrom = "forge.autopay_mandates a JOIN forge.plan_versions v ON v.id=a.plan_version_id JOIN forge.plans p ON p.id=v.plan_id";
const publicMandate = (m: MandateRow) => ({
  id: m.id, memberId: m.memberId, planName: m.planName, url: m.status === "created" ? m.shortUrl : null, amountMinor: m.amountMinor, currency: m.currency,
  status: m.status, nextChargeAt: m.nextChargeAt, paidCount: m.paidCount, lastError: m.lastError, createdAt: m.createdAt,
});

const STATUS: Record<string, string> = {
  created: "created", authenticated: "active", active: "active", pending: "pending", halted: "halted", paused: "paused",
  cancelled: "cancelled", completed: "completed", expired: "expired",
};
const ENDED = ["cancelled", "completed", "expired", "failed"];

const studentName = "(SELECT trim(first_name||' '||last_name) FROM forge.members WHERE id=$1)";

/** Copies Razorpay's status to our row and tells staff when it matters. Without `sentAt` it is a direct answer; a message older than the last one is ignored. */
async function applyMandate(context: Context, b: Branch, mandateId: string, remote: RazorpaySubscription, sentAt: Date | null): Promise<void> {
  await asGateway(context, b, () => context.db.transaction(async () => {
    const row = await context.db.one<{ status: string; memberId: string; lastEventAt: Date | null; providerRef: string | null }>(`
      SELECT status,member_id AS "memberId",last_event_at AS "lastEventAt",provider_ref AS "providerRef" FROM forge.autopay_mandates WHERE id=$1 AND branch_id=$2 FOR UPDATE
    `, [mandateId, b.id]);
    const status = STATUS[remote.status];
    if (!row || !status || (row.providerRef && row.providerRef !== remote.id) || ENDED.includes(row.status)) return;
    if (sentAt && row.lastEventAt && new Date(row.lastEventAt).getTime() > sentAt.getTime()) return;
    await context.db.rows(`
      UPDATE forge.autopay_mandates SET status=$2::varchar,provider_ref=$3,next_charge_at=$4,paid_count=greatest(paid_count,$5),last_event_at=greatest(last_event_at,$6),
        last_error=CASE WHEN $2::varchar IN ('pending','halted') THEN last_error END,updated_at=now() WHERE id=$1
    `, [mandateId, status, remote.id, ENDED.includes(status) ? null : seconds(remote.charge_at), remote.paid_count ?? 0, sentAt ?? new Date()]);
    if (status === row.status) return;
    const name = (await context.db.one<{ name: string }>(`SELECT ${studentName} AS name`, [row.memberId]))?.name ?? "A student";
    const text: Partial<Record<string, [string, string]>> = {
      active: [`Autopay is on for ${name}`, "Fees will be collected automatically and the enrolment renewed each time."],
      pending: [`Autopay could not charge ${name}`, "Razorpay will try again. No fee has been received for this period yet."],
      halted: [`Autopay stopped for ${name}`, "Every retry failed. Ask the student to pay another way or turn autopay on again."],
      paused: [`Autopay is paused for ${name}`, "Nothing will be charged until it is resumed."],
      cancelled: [`Autopay was turned off for ${name}`, "Collect the next fee another way."],
      completed: [`Autopay has ended for ${name}`, "All its charges are done. Turn it on again to continue."],
    };
    const message = text[status];
    if (message) await notifyStaff(context, b.id, { kind: "autopay", title: message[0], body: message[1], href: `/members/${row.memberId}`, memberId: row.memberId, tag: `autopay-${mandateId}` });
  }));
}

const seconds = (value: number | null | undefined) => (value ? new Date(value * 1000) : null);

/** One automatic charge: pays the running enrolment if it is still unpaid, otherwise renews it. */
async function applyCharge(context: Context, b: Branch, mandateId: string, remote: RazorpaySubscription, payment: RazorpayPayment): Promise<Settled | null> {
  return asGateway(context, b, () => context.db.transaction(async () => {
    const mandate = await context.db.one<{ memberId: string; planVersionId: string }>(
      'SELECT member_id AS "memberId",plan_version_id AS "planVersionId" FROM forge.autopay_mandates WHERE id=$1 AND branch_id=$2', [mandateId, b.id]);
    if (!mandate) return null;
    let problem: string | null = null;
    const settled = await settle(context, b, mandate.memberId, payment, async () => {
      const today = gymDay(b.timeZone);
      await reconcileMember(context, b, mandate.memberId, today);
      const latest = await context.db.one<{ id: string; startDate: string; endDate: string; status: string; cancelling: boolean; unpaidInvoiceId: string | null }>(`
        SELECT s.id,s.start_date AS "startDate",s.end_date AS "endDate",s.status,s.cancel_effective_date IS NOT NULL AS cancelling,
          (SELECT i.id FROM forge.invoices i WHERE i.membership_id=s.id AND i.status IN ('open','partially_paid') ORDER BY i.issue_date LIMIT 1) AS "unpaidInvoiceId"
        FROM forge.memberships s WHERE s.branch_id=$1 AND s.member_id=$2 AND s.status<>'cancelled' ORDER BY s.start_date DESC LIMIT 1
      `, [b.id, mandate.memberId]);
      if (latest?.unpaidInvoiceId) return latest.unpaidInvoiceId;
      if (!latest || latest.cancelling || !["active", "expired"].includes(latest.status)) {
        problem = latest?.status === "scheduled" ? "The next enrolment is already paid" : latest?.status === "frozen" ? "The enrolment is frozen" : "There is no enrolment to renew";
        return null;
      }
      const start = latest.endDate >= today ? addDays(latest.endDate, 1) : today;
      const cycleEnd = seconds(remote.current_end);
      try {
        // Its own savepoint: whatever stops the renewal, the money is still saved.
        const renewed = await context.db.transaction(() => createMembership(context, b, mandate.memberId, mandate.planVersionId, start, today, latest.id,
          { coverUntil: cycleEnd ? gymDay(b.timeZone, cycleEnd) : null }));
        return renewed.invoice.id;
      } catch (error) {
        if (!(error instanceof Problem)) throw error;
        problem = "The enrolment could not be renewed";
        return null;
      }
    }, "Autopay");
    if (!settled) return null;
    await context.db.rows("UPDATE forge.autopay_mandates SET last_error=$2,updated_at=now() WHERE id=$1", [mandateId, problem]);
    if (problem) {
      const name = (await context.db.one<{ name: string }>(`SELECT ${studentName} AS name`, [mandate.memberId]))?.name ?? "A student";
      await notifyStaff(context, b.id, {
        kind: "autopay", title: `Check the autopay payment from ${name}`, body: `${problem}, so the money that paid no invoice is kept as credit.`,
        href: `/members/${mandate.memberId}`, memberId: mandate.memberId, tag: `autopay-credit-${mandateId}`,
      });
    }
    return settled;
  }));
}

async function refreshMandate(context: Context, b: Branch, keys: RazorpayKeys, mandate: Pick<MandateRow, "id" | "providerRef">): Promise<void> {
  if (!mandate.providerRef) return;
  const remote = await razorpay<RazorpaySubscription>(keys, "GET", `/subscriptions/${encodeURIComponent(mandate.providerRef)}`);
  // Charges whose message never arrived are found through the subscription's invoices.
  const invoices = await razorpay<{ items?: { payment_id?: string | null; status?: string }[] }>(keys, "GET", `/invoices?subscription_id=${encodeURIComponent(mandate.providerRef)}&count=6`);
  const paid = (invoices.items ?? []).filter((i) => i.status === "paid" && i.payment_id).map((i) => i.payment_id!).reverse();
  if (paid.length) {
    const known = await context.db.rows<{ ref: string }>("SELECT external_reference AS ref FROM forge.payments WHERE branch_id=$1 AND method=$2 AND external_reference=ANY($3::text[])", [b.id, PROVIDER, paid]);
    for (const paymentId of paid.filter((ref) => !known.some((k) => k.ref === ref))) {
      const payment = await razorpay<RazorpayPayment>(keys, "GET", `/payments/${encodeURIComponent(paymentId)}`);
      if (!isCaptured(payment)) continue;
      const settled = await applyCharge(context, b, mandate.id, remote, payment);
      if (settled) await refreshAccessAfterPayment(context, b, settled.memberId);
    }
  }
  await applyMandate(context, b, mandate.id, remote, null);
}

async function cancelMandate(context: Context, b: Branch, keys: RazorpayKeys, mandate: Pick<MandateRow, "id" | "providerRef">): Promise<void> {
  if (!mandate.providerRef) {
    await context.db.rows("UPDATE forge.autopay_mandates SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [mandate.id]);
    return;
  }
  try {
    const remote = await razorpay<RazorpaySubscription>(keys, "POST", `/subscriptions/${encodeURIComponent(mandate.providerRef)}/cancel`, { cancel_at_cycle_end: false });
    await applyMandate(context, b, mandate.id, remote, null);
  } catch (error) {
    if (!(error instanceof RazorpayError) || error.upstreamStatus !== 400) throw error;
    await refreshMandate(context, b, keys, mandate);
  }
}

/** Razorpay keeps its own copy of a fee plan. Ours never change once made, so one copy per price is enough. */
async function gatewayPlan(context: Context, b: Branch, keys: RazorpayKeys, plan: { id: string; name: string; days: number; priceMinor: number; currency: string }): Promise<string> {
  const saved = await context.db.one<{ ref: string }>("SELECT provider_ref AS ref FROM forge.gateway_plans WHERE branch_id=$1 AND key_id=$2 AND plan_version_id=$3", [b.id, keys.keyId, plan.id]);
  if (saved) return saved.ref;
  const { period, interval } = chargePeriod(plan.days)!;
  const remote = await razorpay<{ id: string }>(keys, "POST", "/plans", { period, interval, item: { name: plan.name.slice(0, 100), amount: plan.priceMinor, currency: plan.currency } });
  await context.db.rows("INSERT INTO forge.gateway_plans (branch_id,key_id,plan_version_id,provider_ref) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [b.id, keys.keyId, plan.id, remote.id]);
  return remote.id;
}

async function startAutopay(context: Context, b: Branch, keys: RazorpayKeys, memberId: string, sms: boolean): Promise<MandateRow> {
  const a = identify(context);
  const today = gymDay(b.timeZone);
  const target = await context.db.one<{
    name: string; phone: string | null; email: string | null; planVersionId: string | null; planName: string; days: number; priceMinor: number; currency: string;
    endDate: string; unpaid: boolean;
  }>(`
    SELECT trim(m.first_name||' '||m.last_name) AS name,m.phone,m.email,s.*
    FROM forge.members m LEFT JOIN LATERAL (
      SELECT v.id AS "planVersionId",p.name AS "planName",v.duration_days AS days,v.price_minor::float8 AS "priceMinor",v.currency,e.end_date AS "endDate",
        EXISTS (SELECT 1 FROM forge.invoices i WHERE i.membership_id=e.id AND i.status IN ('open','partially_paid')) AS unpaid
      FROM forge.memberships e JOIN forge.plan_versions v ON v.id=e.plan_version_id JOIN forge.plans p ON p.id=v.plan_id
      WHERE e.branch_id=$2 AND e.member_id=m.id AND e.status IN ('active','scheduled','expired') AND e.cancel_effective_date IS NULL
      ORDER BY e.start_date DESC LIMIT 1) s ON true
    WHERE m.id=$1 AND m.branch_id=$2 AND m.status<>'anonymized'
  `, [memberId, b.id]);
  if (!target) missing("Student not found.");
  if (await context.db.one("SELECT 1 FROM forge.members WHERE id=$1 AND discount_minor>0 AND coalesce(discount_left,1)>0", [memberId])) {
    conflict("Autopay charges the full fee, so it can't be used for a student with a discount.", "autopay-discount");
  }
  if (!target.planVersionId || target.priceMinor <= 0) conflict("Enrol the student in a fee plan first. Autopay renews that plan.", "autopay-needs-enrolment");
  const period = chargePeriod(target.days);
  if (!period) conflict("Autopay needs a fee plan of at least 7 days.", "autopay-plan-too-short");

  await context.db.rows(`UPDATE forge.autopay_mandates SET status='failed',updated_at=now() WHERE member_id=$1 AND status='creating' AND created_at<now()-interval '${STALE_CREATING}'`, [memberId]);
  const live = await liveMandate(context, b.id, memberId);
  if (live) {
    if (live.status === "created" && live.planVersionId === target.planVersionId) return live;
    if (live.status !== "created") conflict("Autopay is already set up for this student.", "autopay-exists");
    // Waiting for approval on an old plan: replace it.
    await cancelMandate(context, b, keys, live);
  }

  const mandateId = id("aut");
  const inserted = await context.db.one(`
    INSERT INTO forge.autopay_mandates (id,branch_id,member_id,plan_version_id,provider,amount_minor,currency,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (member_id) WHERE status IN (${LIVE.map((s) => `'${s}'`).join(",")}) DO NOTHING RETURNING id
  `, [mandateId, b.id, memberId, target.planVersionId, PROVIDER, target.priceMinor, target.currency, a.userId]);
  if (!inserted) conflict("Autopay is already being set up for this student.", "autopay-exists");
  const person = customer(target);
  // Already paid up: the first charge waits for the day this enrolment ends.
  const firstCharge = branchLocalToUtc(b.timeZone, target.endDate, "06:00:00");
  const later = !target.unpaid && target.endDate >= today && firstCharge.getTime() > Date.now() + 3_600_000;
  let remote: RazorpaySubscription;
  try {
    const planRef = await gatewayPlan(context, b, keys, { id: target.planVersionId, name: target.planName, days: target.days, priceMinor: target.priceMinor, currency: target.currency });
    remote = await razorpay<RazorpaySubscription>(keys, "POST", "/subscriptions", {
      plan_id: planRef, total_count: period.charges, quantity: 1, customer_notify: true,
      ...(later ? { start_at: Math.floor(firstCharge.getTime() / 1000) } : { expire_by: Math.floor(Date.now() / 1000) + LINK_DAYS * 86_400 }),
      ...(sms && person.contact ? { notify_info: { notify_phone: person.contact } } : {}),
      notes: { forge_ref: mandateId },
    });
  } catch (error) {
    await context.db.rows("UPDATE forge.autopay_mandates SET status='failed',last_error=$2,updated_at=now() WHERE id=$1 AND status='creating'",
      [mandateId, error instanceof Problem ? error.message.slice(0, 300) : null]);
    throw error;
  }
  await context.db.rows(`
    UPDATE forge.autopay_mandates SET status=CASE WHEN status='creating' THEN 'created' ELSE status END,provider_ref=$2,short_url=$3,
      next_charge_at=coalesce(next_charge_at,$4),updated_at=now() WHERE id=$1
  `, [mandateId, remote.id, safeUrl(remote.short_url), later ? firstCharge : null]);
  await audit(context, "autopay.created", "autopay_mandate", mandateId, { memberId, amountMinor: target.priceMinor });
  return (await liveMandate(context, b.id, memberId))!;
}

function liveMandate(context: Context, branchId: string, memberId: string) {
  return context.db.one<MandateRow>(`SELECT ${mandateFields} FROM ${mandateFrom} WHERE a.member_id=$1 AND a.branch_id=$2 AND a.status=ANY($3::text[])`, [memberId, branchId, LIVE]);
}

async function createAutopay(context: Context) {
  await throttle(context, "autopay", identify(context).userId, 10, "global");
  const body = await json(context, 1_024);
  const memberId = string(body.memberId, "memberId", 64);
  const sms = body.sms === undefined ? false : bool(body.sms, "sms");
  const b = await branch(context);
  const { keys, autopay } = await gateway(context, b.id);
  if (!autopay) conflict("Autopay is turned off for this branch.", "autopay-off");
  return created(context, "/autopay", publicMandate(await startAutopay(context, b, keys, memberId, sms)));
}

async function listAutopay(context: Context) {
  queryKeys(context, ["cursor", "limit", "memberId", "live"]);
  const a = identify(context);
  const pageSize = limit(context, 25);
  const memberId = optional(context.query.get("memberId"), "memberId", 64);
  const live = context.query.get("live") === "true";
  const filter = `autopay:${memberId ?? ""}:${live}`;
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<MandateRow & { memberName: string; memberCode: string }>(`
    SELECT ${mandateFields},trim(m.first_name||' '||m.last_name) AS "memberName",m.member_code AS "memberCode"
    FROM ${mandateFrom} JOIN forge.members m ON m.id=a.member_id
    WHERE a.branch_id=$1 AND ($2::text IS NULL OR a.member_id=$2) AND (NOT $3::bool OR a.status=ANY($4::text[]))
      AND ($5::timestamptz IS NULL OR (date_trunc('milliseconds',a.created_at),a.id)<($5::timestamptz,$6::text))
    ORDER BY date_trunc('milliseconds',a.created_at) DESC,a.id DESC LIMIT $7
  `, [a.branchId, memberId, live, LIVE, cursor?.createdAt ?? null, cursor?.id ?? null, pageSize + 1]);
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: new Date(row.createdAt).toISOString(), id: row.id }));
  return { ...page, items: page.items.map((row) => ({ ...publicMandate(row), memberName: row.memberName, memberCode: row.memberCode })) };
}

const updateAutopay = (action: typeof refreshMandate, name: string) => async (context: Context) => {
  await throttle(context, "autopay", identify(context).userId, 10, "global");
  const b = await branch(context);
  const read = async () => {
    const row = await context.db.one<MandateRow>(`SELECT ${mandateFields} FROM ${mandateFrom} WHERE a.id=$1 AND a.branch_id=$2`, [context.params.id, b.id]);
    if (!row) missing("Autopay not found.");
    return row;
  };
  const mandate = await read();
  const { keys } = await gateway(context, b.id, { evenIfOff: true });
  await action(context, b, keys, mandate);
  const now = await read();
  if (now.status !== mandate.status) await audit(context, `autopay.${name}`, "autopay_mandate", mandate.id, { from: mandate.status, to: now.status });
  return publicMandate(now);
};

/** A cancelled enrolment must not be charged again. Staff see it in the bell if Razorpay cannot be reached. */
export async function stopAutopayBestEffort(context: Context, branchId: string, memberId: string): Promise<void> {
  const live = await liveMandate(context, branchId, memberId).catch(() => undefined);
  if (!live) return;
  try {
    const b = await loadBranch(context, branchId);
    const { keys } = await gateway(context, branchId, { evenIfOff: true });
    await cancelMandate(context, b, keys, live);
  } catch {
    await context.db.transaction(() => notifyStaff(context, branchId, {
      kind: "autopay", title: "Turn off autopay by hand", body: "The enrolment was cancelled but Razorpay could not be reached, so the student can still be charged.",
      href: `/members/${memberId}`, memberId, tag: `autopay-${live.id}`,
    })).catch(() => undefined);
  }
}

// ---------- Student app ----------

async function studentPay(context: Context) {
  const { memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const invoiceId = string((await json(context, 1_024)).invoiceId, "invoiceId", 64);
  const b = await branch(context);
  const { keys, studentPay: allowed } = await gateway(context, b.id);
  if (!allowed) conflict("Paying in the app is turned off. Ask the academy how to pay.", "online-payments-off");
  const link = await linkForInvoice(context, b, keys, invoiceId, { memberId, sms: false });
  return { url: link.shortUrl };
}

async function studentAutopay(context: Context) {
  const { memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const b = await branch(context);
  const { keys, autopay } = await gateway(context, b.id);
  if (!autopay) conflict("Autopay is turned off. Ask the academy how to pay.", "autopay-off");
  return { url: (await startAutopay(context, b, keys, memberId, false)).shortUrl };
}

async function studentStopAutopay(context: Context) {
  const { memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const b = await branch(context);
  const live = await liveMandate(context, b.id, memberId);
  if (!live) return { status: "cancelled" };
  const { keys } = await gateway(context, b.id, { evenIfOff: true });
  await cancelMandate(context, b, keys, live);
  await audit(context, "autopay.cancelled", "autopay_mandate", live.id, { by: "student" });
  return { status: "cancelled" };
}

// ---------- Webhook ----------

interface RazorpayEvent {
  event: string; created_at?: number;
  payload: { payment_link?: { entity?: RazorpayLink }; payment?: { entity?: RazorpayPayment }; subscription?: { entity?: RazorpaySubscription } };
}

/** Whether a verified body is one of Razorpay's own messages. */
export const isRazorpayEvent = (body: Record<string, unknown>): boolean => typeof body.event === "string" && typeof body.payload === "object" && body.payload !== null;

/**
 * Handles one verified message. Razorpay repeats messages and sends them in any order, and turns the
 * webhook off after a day of errors, so anything Forge has no use for is accepted and noted.
 */
export async function receiveRazorpayEvent(context: Context, branchId: string, body: RazorpayEvent, eventId: string) {
  const b = await loadBranch(context, branchId);
  const known = await context.db.one("SELECT 1 FROM forge.payment_webhook_events WHERE branch_id=$1 AND provider=$2 AND external_event_id=$3", [branchId, PROVIDER, eventId]);
  if (known) return { accepted: true, duplicate: true };
  const { payment_link: link, payment, subscription } = body.payload;
  const paid = payment?.entity ?? null;
  const at = new Date((body.created_at ?? Math.floor(Date.now() / 1000)) * 1000);
  let settled: Settled | null = null;
  let matched = false;

  if (body.event.startsWith("payment_link.") && link?.entity?.id) {
    const row = await context.db.one<{ id: string }>("SELECT id FROM forge.payment_links WHERE branch_id=$1 AND (provider_ref=$2 OR id=$3)", [branchId, link.entity.id, link.entity.reference_id ?? ""]);
    if (row) {
      matched = true;
      settled = await applyLink(context, b, row.id, link.entity, body.event === "payment_link.paid" ? paid : null);
    } else {
      // A course bought in the student app has its own kind of link. Imported here because that file uses this one.
      const order = await (await import("./course-sales")).applyCourseLink(context, b, link.entity, body.event === "payment_link.paid" ? paid : null);
      matched = order.matched;
      settled = order.settled;
    }
  } else if (body.event.startsWith("subscription.") && subscription?.entity?.id) {
    const row = await context.db.one<{ id: string }>("SELECT id FROM forge.autopay_mandates WHERE branch_id=$1 AND (provider_ref=$2 OR id=$3)", [branchId, subscription.entity.id, forgeReference(subscription.entity) ?? ""]);
    if (row) {
      matched = true;
      if (body.event === "subscription.charged" && isCaptured(paid)) settled = await applyCharge(context, b, row.id, subscription.entity, paid);
      await applyMandate(context, b, row.id, subscription.entity, at);
    }
  }

  // Written last: if anything above failed, Razorpay's next try is handled again from the start.
  await context.db.transaction(async () => {
    await insertEvent(context, branchId, eventId, body.event, matched, paid, settled?.paymentId ?? null);
    await context.db.rows("UPDATE forge.provider_connectors SET last_verified_at=now(),last_error=NULL WHERE branch_id=$1 AND category='payment'", [branchId]);
  });
  const { memberId } = settled ?? {};
  if (memberId) await asGateway(context, b, () => refreshAccessAfterPayment(context, b, memberId));
  return { accepted: true, duplicate: false, matched, paymentId: settled?.paymentId ?? null };
}

async function insertEvent(context: Context, branchId: string, eventId: string, type: string, matched: boolean, payment: RazorpayPayment | null, paymentId: string | null) {
  await context.db.rows(`
    INSERT INTO forge.payment_webhook_events (id,branch_id,provider,external_event_id,event_type,signature_verified,payment_id,amount_minor,currency,
      reconciliation_status,payload_summary_json,received_at,processed_at)
    VALUES ($1,$2,$3,$4,$5,true,$6,$7,$8,$9,$10::jsonb,now(),now()) ON CONFLICT DO NOTHING
  `, [id("pwh"), branchId, PROVIDER, eventId, type.slice(0, 64), paymentId, payment && Number.isSafeInteger(payment.amount) ? payment.amount : null,
    payment?.currency?.slice(0, 3).toUpperCase() ?? null, matched ? "matched" : "unmatched", JSON.stringify({ paymentRef: payment?.id ?? null })]);
}

const members = ["member"] as const;
export const onlinePaymentRoutes: Route[] = [
  { method: "GET", path: "/payment-links", access: desk, handler: listLinks },
  { method: "POST", path: "/invoices/{id}/payment-link", access: desk, handler: createLink },
  { method: "POST", path: "/payment-links/{id}/check", access: desk, handler: updateLink(refreshLink, "checked") },
  { method: "POST", path: "/payment-links/{id}/cancel", access: desk, handler: updateLink(closeLink, "cancelled") },
  { method: "GET", path: "/autopay", access: desk, handler: listAutopay },
  { method: "POST", path: "/autopay", access: desk, handler: createAutopay },
  { method: "POST", path: "/autopay/{id}/check", access: desk, handler: updateAutopay(refreshMandate, "checked") },
  { method: "POST", path: "/autopay/{id}/cancel", access: desk, handler: updateAutopay(cancelMandate, "cancelled") },
  { method: "POST", path: "/app/pay", access: members, handler: studentPay },
  { method: "POST", path: "/app/autopay", access: members, handler: studentAutopay },
  { method: "POST", path: "/app/autopay/cancel", access: members, handler: studentStopAutopay },
];
