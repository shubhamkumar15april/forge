import "server-only";
import { addDays, gymDay } from "../domain/dates";
import { choice, json, optional, queryKeys, string } from "../api/input";
import { conflict, forbidden, invalid, missing } from "../api/problem";
import { identify, type Context } from "../api/context";
import { id } from "../platform/crypto";
import { razorpay, RazorpayError, type RazorpayKeys, type RazorpayLink, type RazorpayPayment } from "../platform/razorpay";
import { audit } from "../services/audit";
import { recordInvoice, refreshAccessAfterPayment } from "./billing";
import { branch, type Branch } from "./branches";
import { playableFields, videoTicket, type PlayableVideo } from "./course-videos";
import { throttle } from "./identity/credentials";
import { notifyStaff } from "./notifications";
import { asGateway, customer, gateway, isCaptured, safeUrl, settle, type Settled } from "./online-payments";
import { student } from "./student-app-shared";
import { cleanCode, MAX_LESSONS, ORDER_MINUTES, priceWith } from "../../lib/courses/shared";

/*
 * Selling and watching courses.
 *
 * Every sale is a row in course_orders: bought online, sold at the desk or given
 * for free. An online sale makes no invoice until the money has arrived, so a
 * student who changes their mind owes nothing and is never stopped at the door.
 * What a student may watch now is one row in course_access.
 */

interface CourseRow { id: string; title: string; priceMinor: number; currency: string; accessDays: number | null; status: string }
const activeAccess = (alias: string) => `(${alias}.ends_at IS NULL OR ${alias}.ends_at>now())`;

async function courseFor(context: Context, branchId: string, courseId: string | undefined, forStudent: boolean): Promise<CourseRow> {
  const course = await context.db.one<CourseRow>(`
    SELECT id,title,price_minor::float8 AS "priceMinor",currency,access_days AS "accessDays",status FROM forge.courses WHERE id=$1 AND branch_id=$2 AND (NOT $3::bool OR status='published')
  `, [courseId, branchId, forStudent]);
  if (!course) missing(forStudent ? "This course is not on sale any more." : "Course not found.");
  return course;
}

const hasCourse = async (context: Context, courseId: string, memberId: string) =>
  Boolean(await context.db.one(`SELECT 1 FROM forge.course_access x WHERE x.course_id=$1 AND x.member_id=$2 AND ${activeAccess("x")}`, [courseId, memberId]));

interface CouponRow { id: string; code: string; percentOff: number | null; amountOffMinor: number | null }

/** The coupon, or a reason in plain words why it cannot be used. Inside a transaction it is locked, so the last use is sold once. */
async function couponFor(context: Context, branchId: string, courseId: string, memberId: string, code: string | null, lock: boolean): Promise<CouponRow | null> {
  if (!code) return null;
  const row = await context.db.one<CouponRow & { courseId: string | null; started: boolean; ended: boolean; active: boolean; maxUses: number | null }>(`
    SELECT id,code,percent_off AS "percentOff",amount_off_minor::float8 AS "amountOffMinor",course_id AS "courseId",starts_at<=now() AS started,
      coalesce(ends_at<=now(),false) AS ended,active,max_uses AS "maxUses" FROM forge.course_coupons WHERE branch_id=$1 AND code=$2 ${lock ? "FOR UPDATE" : ""}
  `, [branchId, cleanCode(code)]);
  if (!row || !row.active || !row.started) invalid("This coupon code is not valid.");
  if (row.ended) invalid("This coupon has expired.");
  if (row.courseId && row.courseId !== courseId) invalid("This coupon is for another course.");
  const used = await context.db.one<{ mine: number; all: number }>(`
    SELECT count(*) FILTER (WHERE member_id=$2 AND status='completed')::int AS mine,
      count(*) FILTER (WHERE status='completed' OR (member_id<>$2 AND status IN ('creating','created') AND expires_at>now()))::int AS "all"
    FROM forge.course_orders WHERE coupon_id=$1
  `, [row.id, memberId]);
  if (used?.mine) invalid("You have already used this coupon.");
  if (row.maxUses !== null && (used?.all ?? 0) >= row.maxUses) invalid("This coupon has been used up.");
  return row;
}

/** Lets the student watch, from now. */
async function grant(context: Context, branchId: string, course: Pick<CourseRow, "id" | "accessDays">, memberId: string, orderId: string): Promise<void> {
  await context.db.rows(`
    INSERT INTO forge.course_access (course_id,member_id,branch_id,order_id,starts_at,ends_at) VALUES ($1,$2,$3,$4,now(),now()+make_interval(days=>$5::int))
    ON CONFLICT (course_id,member_id) DO UPDATE SET order_id=excluded.order_id,starts_at=excluded.starts_at,ends_at=excluded.ends_at
  `, [course.id, memberId, branchId, orderId, course.accessDays]);
}

interface NewOrder { course: CourseRow; memberId: string; coupon: CouponRow | null; amountMinor: number; source: "online" | "desk" | "free"; status: "creating" | "completed"; invoiceId?: string | null }
async function insertOrder(context: Context, branchId: string, order: NewOrder): Promise<string> {
  const orderId = id("cor");
  await context.db.rows(`
    INSERT INTO forge.course_orders (id,branch_id,member_id,course_id,coupon_id,source,list_minor,amount_minor,currency,status,invoice_id,expires_at,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::varchar,$11,CASE WHEN $10::varchar='creating' THEN now()+interval '${ORDER_MINUTES} minutes' END,$12)
  `, [orderId, branchId, order.memberId, order.course.id, order.coupon?.id ?? null, order.source, order.course.priceMinor, order.amountMinor,
    order.course.currency, order.status, order.invoiceId ?? null, identify(context).userId]);
  return orderId;
}

/** One sale at a time per student. */
async function lockStudent(context: Context, branchId: string, memberId: string) {
  const row = await context.db.one<{ name: string; phone: string | null; email: string | null }>(
    "SELECT trim(first_name||' '||last_name) AS name,phone,email FROM forge.members WHERE id=$1 AND branch_id=$2 AND status<>'anonymized' FOR UPDATE", [memberId, branchId]);
  if (!row) missing("Student not found.");
  return row;
}

// ---------- Buying in the student app ----------

interface OpenOrder { id: string; courseId: string; status: string; providerRef: string | null; shortUrl: string | null; amountMinor: number; couponId: string | null; expiresAt: Date; stale: boolean }

const openOrder = (context: Context, courseId: string, memberId: string) => context.db.one<OpenOrder>(`
  SELECT id,course_id AS "courseId",status,provider_ref AS "providerRef",short_url AS "shortUrl",amount_minor::float8 AS "amountMinor",coupon_id AS "couponId",expires_at AS "expiresAt",
    created_at<now()-interval '2 minutes' AS stale FROM forge.course_orders WHERE course_id=$1 AND member_id=$2 AND status IN ('creating','created')
`, [courseId, memberId]);

/** Brings an order up to date with Razorpay. A payment is saved with its invoice, and the course opens, in one step. */
async function applyOrder(context: Context, b: Branch, orderId: string, remote: Pick<RazorpayLink, "id" | "status">, payment: RazorpayPayment | null): Promise<Settled | null> {
  return asGateway(context, b, () => context.db.transaction(async () => {
    const order = await context.db.one<{ memberId: string; courseId: string; amountMinor: number; providerRef: string | null; title: string; accessDays: number | null }>(`
      SELECT o.member_id AS "memberId",o.course_id AS "courseId",o.amount_minor::float8 AS "amountMinor",o.provider_ref AS "providerRef",c.title,c.access_days AS "accessDays"
      FROM forge.course_orders o JOIN forge.courses c ON c.id=o.course_id WHERE o.id=$1 AND o.branch_id=$2
    `, [orderId, b.id]);
    if (!order || (order.providerRef && order.providerRef !== remote.id)) return null;
    if (!isCaptured(payment)) {
      if (["cancelled", "expired"].includes(remote.status)) {
        await context.db.rows("UPDATE forge.course_orders SET status=$2,updated_at=now() WHERE id=$1 AND status IN ('creating','created')", [orderId, remote.status]);
      }
      return null;
    }
    let invoiceId: string | null = null;
    let twice = false;
    const settled = await settle(context, b, order.memberId, payment, async () => {
      twice = await hasCourse(context, order.courseId, order.memberId);
      if (twice) return null;
      const today = gymDay(b.timeZone);
      invoiceId = (await recordInvoice(context, b, order.memberId, today, today,
        [{ description: `Course: ${order.title}`, quantity: 1, unitPriceMinor: order.amountMinor, planVersionId: null }], null, payment.currency.toUpperCase())).id;
      return invoiceId;
    }, `Course: ${order.title}`);
    if (!settled) return null;
    await context.db.rows("UPDATE forge.course_orders SET status='completed',payment_id=$2,invoice_id=$3,provider_ref=$4,updated_at=now() WHERE id=$1", [orderId, settled.paymentId, invoiceId, remote.id]);
    if (twice) {
      await notifyStaff(context, b.id, {
        kind: "refund", title: `Paid twice for the course ${order.title}`, body: "The student already had this course, so the money is kept as their credit. Refund it or use it for fees.",
        href: `/members/${order.memberId}`, memberId: order.memberId, tag: `course-twice-${orderId}`,
      });
    } else await grant(context, b.id, { id: order.courseId, accessDays: order.accessDays }, order.memberId, orderId);
    await audit(context, "course.bought", "course", order.courseId, { orderId, memberId: order.memberId, amountMinor: payment.amount });
    return settled;
  }));
}

/** From the webhook: the link may belong to a course order. */
export async function applyCourseLink(context: Context, b: Branch, remote: RazorpayLink, payment: RazorpayPayment | null): Promise<{ matched: boolean; settled: Settled | null }> {
  const row = await context.db.one<{ id: string }>("SELECT id FROM forge.course_orders WHERE branch_id=$1 AND (provider_ref=$2 OR id=$3)", [b.id, remote.id, remote.reference_id ?? ""]);
  return row ? { matched: true, settled: await applyOrder(context, b, row.id, remote, payment) } : { matched: false, settled: null };
}

/** Asks Razorpay how an order stands. */
async function refreshOrder(context: Context, b: Branch, keys: RazorpayKeys, order: OpenOrder): Promise<Settled | null> {
  if (!order.providerRef) return null;
  const remote = await razorpay<RazorpayLink>(keys, "GET", `/payment_links/${encodeURIComponent(order.providerRef)}`);
  const paid = [remote.payments ?? []].flat().find((p) => p.status === "captured");
  const payment = remote.status === "paid" && paid ? await razorpay<RazorpayPayment>(keys, "GET", `/payments/${encodeURIComponent(paid.payment_id)}`) : null;
  return applyOrder(context, b, order.id, remote, payment);
}

/** Closes the payment page of an order. If it was paid in the meantime the payment is saved instead. */
async function closeOrder(context: Context, b: Branch, keys: RazorpayKeys, order: OpenOrder): Promise<Settled | null> {
  if (!order.providerRef) {
    await context.db.rows("UPDATE forge.course_orders SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [order.id]);
    return null;
  }
  try {
    const remote = await razorpay<RazorpayLink>(keys, "POST", `/payment_links/${encodeURIComponent(order.providerRef)}/cancel`);
    return await applyOrder(context, b, order.id, remote, null);
  } catch (error) {
    if (!(error instanceof RazorpayError) || error.upstreamStatus !== 400) throw error;
    return refreshOrder(context, b, keys, order);
  }
}

const codeInput = async (context: Context) => optional((await json(context, 1_024)).couponCode, "Coupon", 40);

/** What the course costs this student with a coupon. */
export async function quoteCourse(context: Context) {
  const { branchId, memberId } = student(context);
  await throttle(context, "course-coupon", memberId, 10, "global");
  const code = await codeInput(context);
  const course = await courseFor(context, branchId, context.params.id, true);
  const coupon = await couponFor(context, branchId, course.id, memberId, code, false);
  return { listMinor: course.priceMinor, totalMinor: priceWith(course.priceMinor, coupon), currency: course.currency, couponCode: coupon?.code ?? null };
}

/** `{ url }` of the payment page, or `{ owned: true }` when nothing has to be paid. */
export async function buyCourse(context: Context) {
  const { branchId, memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const code = await codeInput(context);
  const b = await branch(context);
  const course = await courseFor(context, branchId, context.params.id, true);
  if (await hasCourse(context, course.id, memberId)) return { owned: true };

  const waiting = await openOrder(context, course.id, memberId);
  if (waiting?.status === "creating" && !waiting.stale) conflict("The payment page is being made. Try again in a moment.", "order-in-progress");
  let keys: RazorpayKeys | null = null;
  if (waiting) {
    keys = (await gateway(context, b.id, { evenIfOff: true })).keys;
    const wanted = await couponFor(context, branchId, course.id, memberId, code, false);
    const same = waiting.status === "created" && waiting.couponId === (wanted?.id ?? null) && waiting.amountMinor === priceWith(course.priceMinor, wanted)
      && new Date(waiting.expiresAt).getTime() > Date.now() + 5 * 60_000;
    // The same page can be used again, unless it was paid and the news has not arrived.
    const settled = same ? await refreshOrder(context, b, keys, waiting) : await closeOrder(context, b, keys, waiting);
    if (settled) {
      await refreshAccessAfterPayment(context, b, memberId);
      return { owned: true };
    }
    if (same && (await openOrder(context, course.id, memberId))?.id === waiting.id) return { url: waiting.shortUrl };
  }

  const placed = await context.db.transaction(async () => {
    const person = await lockStudent(context, branchId, memberId);
    const coupon = await couponFor(context, branchId, course.id, memberId, code, true);
    const amountMinor = priceWith(course.priceMinor, coupon);
    if (await hasCourse(context, course.id, memberId)) return null;
    if (await openOrder(context, course.id, memberId)) conflict("The payment page is being made. Try again in a moment.", "order-in-progress");
    if (amountMinor === 0) {
      await grant(context, branchId, course, memberId, await insertOrder(context, branchId, { course, memberId, coupon, amountMinor, source: "free", status: "completed" }));
      await audit(context, "course.taken_free", "course", course.id, { memberId, coupon: coupon?.code ?? null });
      return null;
    }
    const online = await gateway(context, b.id);
    if (!online.studentPay) conflict("Paying in the app is turned off. Ask the academy how to buy this course.", "online-payments-off");
    keys = online.keys;
    return { orderId: await insertOrder(context, branchId, { course, memberId, coupon, amountMinor, source: "online", status: "creating" }), amountMinor, person };
  });
  if (!placed) return { owned: true };

  const { orderId, amountMinor, person } = placed;
  try {
    const remote = await razorpay<RazorpayLink>(keys!, "POST", "/payment_links", {
      amount: amountMinor, currency: course.currency, reference_id: orderId, description: `${b.name}: ${course.title}`.slice(0, 200),
      expire_by: Math.floor(Date.now() / 1000) + ORDER_MINUTES * 60, customer: customer(person), notify: { sms: false, email: false },
      reminder_enable: false, notes: { forge_ref: orderId, course: course.title.slice(0, 200) },
    });
    const url = safeUrl(remote.short_url);
    await context.db.rows(`UPDATE forge.course_orders SET status=CASE WHEN status='creating' THEN 'created' ELSE status END,provider_ref=$2,short_url=$3,updated_at=now() WHERE id=$1`, [orderId, remote.id, url]);
    return { url };
  } catch (error) {
    await context.db.rows("UPDATE forge.course_orders SET status='failed',updated_at=now() WHERE id=$1 AND status='creating'", [orderId]);
    throw error;
  }
}

/** "I have paid": asks Razorpay when its message has not arrived. */
export async function checkCourse(context: Context) {
  const { memberId } = student(context);
  await throttle(context, "student-pay", memberId, 5, "global");
  const b = await branch(context);
  const order = await openOrder(context, context.params.id!, memberId);
  if (order) {
    const { keys } = await gateway(context, b.id, { evenIfOff: true });
    if (await refreshOrder(context, b, keys, order)) await refreshAccessAfterPayment(context, b, memberId);
  }
  return { owned: await hasCourse(context, context.params.id!, memberId) };
}

// ---------- At the desk ----------

export async function courseStudents(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const course = await courseFor(context, a.branchId, context.params.id, false);
  const items = await context.db.rows(`
    SELECT x.member_id AS "memberId",trim(m.first_name||' '||m.last_name) AS name,m.member_code AS "memberCode",x.starts_at AS "startsAt",x.ends_at AS "endsAt",
      o.source,o.amount_minor::float8 AS "amountMinor",o.currency,o.invoice_id AS "invoiceId",k.code AS "couponCode",
      (SELECT count(*)::int FROM forge.course_progress p JOIN forge.course_lessons l ON l.id=p.lesson_id WHERE p.member_id=x.member_id AND l.course_id=x.course_id) AS "lessonsDone"
    FROM forge.course_access x JOIN forge.members m ON m.id=x.member_id LEFT JOIN forge.course_orders o ON o.id=x.order_id LEFT JOIN forge.course_coupons k ON k.id=o.coupon_id
    WHERE x.course_id=$1 AND x.branch_id=$2 AND m.status<>'anonymized' ORDER BY x.starts_at DESC,x.member_id LIMIT 500
  `, [course.id, a.branchId]);
  return { items };
}

/** Free, or with an invoice that is paid like any other fee. The student can watch at once either way. */
export async function giveCourse(context: Context) {
  const a = identify(context);
  const body = await json(context, 2_048);
  const memberId = string(body.memberId, "Student", 64);
  const how = choice(body.how, "way to give it", ["free", "invoice"]);
  const code = how === "invoice" ? optional(body.couponCode, "Coupon", 40) : null;
  const b = await branch(context);
  const course = await courseFor(context, a.branchId, context.params.id, false);
  const result = await context.db.transaction(async () => {
    await lockStudent(context, a.branchId, memberId);
    if (await hasCourse(context, course.id, memberId)) conflict("This student already has the course.", "course-owned");
    // An open payment page would take the money a second time.
    if (await openOrder(context, course.id, memberId)) conflict("This student has a payment page open for this course. Wait until it is paid or closes, at most an hour.", "order-open");
    const coupon = await couponFor(context, a.branchId, course.id, memberId, code, true);
    const amountMinor = how === "free" ? 0 : priceWith(course.priceMinor, coupon);
    const today = gymDay(b.timeZone);
    const invoice = amountMinor > 0 ? await recordInvoice(context, b, memberId, today, addDays(today, 7),
      [{ description: `Course: ${course.title}`, quantity: 1, unitPriceMinor: amountMinor, planVersionId: null }], null, course.currency) : null;
    const orderId = await insertOrder(context, a.branchId, { course, memberId, coupon, amountMinor, source: invoice ? "desk" : "free", status: "completed", invoiceId: invoice?.id ?? null });
    await grant(context, a.branchId, course, memberId, orderId);
    await audit(context, "course.given", "course", course.id, { memberId, how, amountMinor, invoiceNumber: invoice?.number ?? null });
    return { memberId, amountMinor, invoiceId: invoice?.id ?? null, invoiceNumber: invoice?.number ?? null };
  });
  return context.respond(result, 201);
}

/** Closes the course for one student. Money is not touched: refund the payment separately. */
export async function takeCourse(context: Context) {
  const a = identify(context);
  return context.db.transaction(async () => {
    const row = await context.db.one("DELETE FROM forge.course_access WHERE course_id=$1 AND member_id=$2 AND branch_id=$3 RETURNING member_id", [context.params.id, context.params.memberId, a.branchId]);
    if (!row) missing("This student does not have the course.");
    await audit(context, "course.removed", "course", context.params.id!, { memberId: context.params.memberId });
    return { removed: true };
  });
}

// ---------- Watching ----------

export async function watchLesson(context: Context) {
  queryKeys(context, ["from"]);
  const { branchId, memberId } = student(context);
  const row = await context.db.one<PlayableVideo & { allowed: boolean }>(`
    SELECT ${playableFields},(EXISTS (SELECT 1 FROM forge.course_access x WHERE x.course_id=c.id AND x.member_id=$3 AND ${activeAccess("x")}) OR (l.preview AND c.status='published')) AS allowed
    FROM forge.course_lessons l JOIN forge.courses c ON c.id=l.course_id JOIN forge.course_videos v ON v.id=l.video_id AND v.status='ready' WHERE l.id=$1 AND l.branch_id=$2
  `, [context.params.id, branchId, memberId]);
  if (!row) missing("This lesson is no longer available.");
  if (!row.allowed) forbidden("This lesson is part of a course you don't have.");
  return videoTicket(context, row);
}

/** Lessons watched to the end. Sending one again changes nothing, so the app may retry after being offline. */
export async function saveProgress(context: Context) {
  const { branchId, memberId } = student(context);
  const { lessonIds } = await json(context, 16_384);
  if (!Array.isArray(lessonIds) || !lessonIds.length || lessonIds.length > MAX_LESSONS) invalid("lessonIds must be a list.");
  await context.db.rows(`
    INSERT INTO forge.course_progress (member_id,lesson_id,branch_id)
    SELECT $1,l.id,$2 FROM forge.course_lessons l JOIN forge.course_access x ON x.course_id=l.course_id AND x.member_id=$1 WHERE l.branch_id=$2 AND l.id=ANY($3::text[]) ON CONFLICT DO NOTHING
  `, [memberId, branchId, lessonIds.map((value) => string(value, "lesson", 64))]);
  return { saved: true };
}

// ---------- What GET /app/sync sends ($1 branch, $2 student) ----------

/** Courses on sale, and hidden ones the student already has. Lessons without a video are left out. */
export const courseSyncSql = `coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'summary',c.summary,'imageRef',c.image_ref,'background',c.background,
    'priceMinor',c.price_minor,'currency',c.currency,'accessDays',c.access_days,'onSale',c.status='published','createdAt',c.created_at,
    'lessons',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'section',l.section,'title',l.title,'notes',l.notes,'preview',l.preview,'videoId',v.id,'seconds',v.seconds,'bytes',v.bytes) ORDER BY l.sort_order,l.created_at)
      FROM forge.course_lessons l JOIN forge.course_videos v ON v.id=l.video_id AND v.status='ready' WHERE l.course_id=c.id),'[]')) ORDER BY c.sort_order,c.created_at DESC)
  FROM forge.courses c WHERE c.branch_id=$1 AND (c.status='published' OR EXISTS (SELECT 1 FROM forge.course_access x WHERE x.course_id=c.id AND x.member_id=$2 AND ${activeAccess("x")}))),'[]')`;

export const myCourseSyncSql = `jsonb_build_object(
    'owned',coalesce((SELECT jsonb_agg(jsonb_build_object('courseId',x.course_id,'endsAt',x.ends_at) ORDER BY x.course_id) FROM forge.course_access x WHERE x.member_id=$2 AND x.branch_id=$1 AND ${activeAccess("x")}),'[]'),
    'done',coalesce((SELECT jsonb_agg(p.lesson_id ORDER BY p.lesson_id) FROM forge.course_progress p WHERE p.member_id=$2 AND p.branch_id=$1),'[]'),
    'waiting',coalesce((SELECT jsonb_agg(o.course_id ORDER BY o.course_id) FROM forge.course_orders o WHERE o.member_id=$2 AND o.branch_id=$1 AND o.status='created'
      AND o.created_at>now()-interval '1 day'),'[]'))`;
