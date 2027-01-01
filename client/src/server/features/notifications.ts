import "server-only";
import { identify, matchVersion, etag, type Context, type Route } from "../api/context";
import { boolean as bool, json, limit, queryKeys, string } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { management } from "../domain/access";
import { id } from "../platform/crypto";
import { decryptProviderSecret, encryptProviderSecret } from "../platform/provider-crypto";
import { createPushKeys, isPushTarget, pushAuthorization, sendPush, type PushKeys } from "../platform/web-push";
import { audit } from "../services/audit";

/*
 * Notifications.
 *
 * Staff: the bell lists every payment and refund and one summary each night. The rows are written by
 * the database (`forge.notify_payment`, `forge.create_daily_summaries`) in the same transaction as the
 * money, and read when the bell is opened. Nothing polls.
 * Students: the app builds its own bell from its saved data; the server only sends the phone alert.
 *
 * Phone and computer alerts wait in `push_outbox` and are sent by the Worker's two-minute run.
 */
const SETTINGS_KEY = "notifications";
const MAX_DEVICES = 10;
/** Alerts sent per scheduler run (Workers Free: 10 ms CPU, 50 subrequests). */
const PUSHES_PER_RUN = 12;
const MAX_ATTEMPTS = 4;

export interface NotificationSettings { staffPayments: boolean; studentPayments: boolean; dailySummary: boolean; dailySummaryTime: string }
const defaults: NotificationSettings = { staffPayments: true, studentPayments: true, dailySummary: true, dailySummaryTime: "21:30" };

async function list(context: Context) {
  queryKeys(context, ["cursor", "limit", "kind"]);
  const a = identify(context);
  const kind = context.query.get("kind");
  if (kind && kind !== "daily_summary") invalid("Choose kind=daily_summary, or leave it out for everything.");
  const pageSize = limit(context, 30);
  const filter = `notifications:${kind ?? ""}`;
  const everyBranch = a.role === "owner";
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ id: string; createdAt: Date }>(`
    SELECT n.id,n.kind,n.title,n.body,n.href,n.day,n.created_at AS "createdAt",n.branch_id AS "branchId",b.name AS "branchName"
    FROM forge.staff_notifications n JOIN forge.branches b ON b.id=n.branch_id
    WHERE ($1::bool OR n.branch_id=$2) AND ($6::text IS NULL OR n.kind=$6::text) AND ($3::timestamptz IS NULL OR (n.created_at,n.id)<($3::timestamptz,$4::text))
    ORDER BY n.created_at DESC,n.id DESC LIMIT $5
  `, [everyBranch, a.branchId, cursor?.createdAt ?? null, cursor?.id ?? null, pageSize + 1, kind]);
  const read = cursor ? undefined : await context.db.one<{ readAt: Date }>('SELECT read_at AS "readAt" FROM forge.staff_notification_reads WHERE user_id=$1', [a.userId]);
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: new Date(row.createdAt).toISOString(), id: row.id }));
  return { ...page, readAt: read?.readAt ?? null };
}

/** One notification with its figures: the whole nightly summary. */
async function get(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const row = await context.db.one(`
    SELECT n.id,n.kind,n.title,n.body,n.href,n.data,n.day,n.created_at AS "createdAt",n.branch_id AS "branchId",b.name AS "branchName"
    FROM forge.staff_notifications n JOIN forge.branches b ON b.id=n.branch_id WHERE n.id=$1 AND ($2::bool OR n.branch_id=$3)
  `, [context.params.id, a.role === "owner", a.branchId]);
  if (!row) missing("Notification not found.");
  return row;
}

/** How many notifications arrived since the person last opened the bell. `$n` numbers are the caller's. */
export const unreadSql = (owner: string, branchId: string, userId: string) => `(SELECT count(*)::int FROM (
  SELECT 1 FROM forge.staff_notifications n WHERE (${owner}::bool OR n.branch_id=${branchId}::text)
    AND n.created_at>greatest(now()-interval '30 days',coalesce((SELECT read_at FROM forge.staff_notification_reads WHERE user_id=${userId}::text),'-infinity'))
  LIMIT 100) unread)`;

async function markRead(context: Context) {
  await context.db.rows(`
    INSERT INTO forge.staff_notification_reads (user_id,read_at) VALUES ($1,now()) ON CONFLICT (user_id) DO UPDATE SET read_at=now()
  `, [identify(context).userId]);
  return { read: true };
}

async function getSettings(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const row = await context.db.one<{ value: Partial<NotificationSettings>; version: number }>(
    "SELECT value,version FROM forge.settings WHERE branch_id=$1 AND key=$2", [a.branchId, SETTINGS_KEY]);
  etag(context, row?.version ?? 0);
  return { ...defaults, ...row?.value, version: row?.version ?? 0 };
}

async function putSettings(context: Context) {
  const a = identify(context);
  const body = await json(context, 2_048);
  const time = string(body.dailySummaryTime, "Summary time", 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid("Choose the time as hours and minutes, for example 21:30.");
  const next: NotificationSettings = {
    staffPayments: bool(body.staffPayments, "staffPayments"), studentPayments: bool(body.studentPayments, "studentPayments"),
    dailySummary: bool(body.dailySummary, "dailySummary"), dailySummaryTime: time,
  };
  return context.db.transaction(async () => {
    const current = await context.db.one<{ version: number }>("SELECT version FROM forge.settings WHERE branch_id=$1 AND key=$2 FOR UPDATE", [a.branchId, SETTINGS_KEY]);
    matchVersion(context, current?.version ?? 0);
    const version = (current?.version ?? 0) + 1;
    await context.db.rows(`
      INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES ($1,$2,$3::jsonb,$4,$5,now())
      ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value,version=excluded.version,updated_by=excluded.updated_by,updated_at=now()
    `, [a.branchId, SETTINGS_KEY, JSON.stringify(next), version, a.userId]);
    await audit(context, "notifications.settings_saved", "branch", a.branchId, { ...next });
    etag(context, version);
    return { ...next, version };
  });
}

/** Puts one line in the staff bell and sends it to their devices. Call it in the transaction it reports on. */
export async function notifyStaff(context: Context, branchId: string, note: {
  kind: "refund" | "autopay"; title: string; body: string; href: string; memberId: string; tag: string;
}) {
  await context.db.rows(`
    INSERT INTO forge.staff_notifications (id,branch_id,kind,title,body,href,member_id) VALUES ($1,$2,$3,left($4,160),left($5,400),$6,$7)
  `, [id("ntf"), branchId, note.kind, note.title, note.body, note.href, note.memberId]);
  await context.db.rows(`
    SELECT forge.queue_staff_push($1,$2,$3,$4,$5) WHERE coalesce((SELECT (value->>'staffPayments')::bool
      FROM forge.settings WHERE branch_id=$1 AND key='${SETTINGS_KEY}'),true)
  `, [branchId, note.title, note.body, note.href, note.tag]);
}

// ---------- Devices ----------

const KEY_CONTEXT = "push-keys";

/** The server's signing key, made the first time a device asks for it. */
async function pushKeys(context: Context): Promise<PushKeys & { contact: string }> {
  const read = () => context.db.one<{ publicKey: string; ciphertext: string; contact: string }>(
    'SELECT public_key AS "publicKey",private_key_ciphertext AS ciphertext,contact FROM forge.push_keys WHERE id=1');
  let row = await read();
  if (!row) {
    const made = createPushKeys();
    await context.db.rows("INSERT INTO forge.push_keys (id,public_key,private_key_ciphertext,contact) VALUES (1,$1,$2,$3) ON CONFLICT DO NOTHING",
      [made.publicKey, encryptProviderSecret(made.privateKey, KEY_CONTEXT), context.request.nextUrl.origin.replace(/^http:/, "https:")]);
    row = await read();
  }
  if (!row) throw new Error("Push keys were not saved");
  return { publicKey: row.publicKey, contact: row.contact, privateKey: decryptProviderSecret(row.ciphertext, KEY_CONTEXT) };
}

async function publicKey(context: Context) {
  queryKeys(context, []);
  return { publicKey: (await pushKeys(context)).publicKey };
}

async function subscribe(context: Context) {
  const a = identify(context);
  const body = await json(context, 4_096);
  const target = { endpoint: string(body.endpoint, "endpoint", 1000), p256dh: string(body.p256dh, "p256dh", 120), auth: string(body.auth, "auth", 40) };
  if (!isPushTarget(target)) invalid("This browser's alert address is not supported.");
  await context.db.transaction(async () => {
    await context.db.rows("SELECT 1 FROM forge.users WHERE id=$1 FOR UPDATE", [a.userId]);
    const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.push_subscriptions WHERE user_id=$1 AND endpoint<>$2", [a.userId, target.endpoint]);
    if ((count?.n ?? 0) >= MAX_DEVICES) conflict(`Alerts are already on for ${MAX_DEVICES} devices. Turn one off first.`);
    // A shared device belongs to whoever signed in last.
    await context.db.rows(`
      INSERT INTO forge.push_subscriptions (id,user_id,app,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (endpoint) DO UPDATE SET user_id=excluded.user_id,app=excluded.app,p256dh=excluded.p256dh,auth=excluded.auth,failures=0
    `, [id("psh"), a.userId, a.role === "member" ? "student" : "staff", target.endpoint, target.p256dh, target.auth]);
  });
  return { subscribed: true };
}

async function unsubscribe(context: Context) {
  const endpoint = string((await json(context, 4_096)).endpoint, "endpoint", 1000);
  await context.db.rows("DELETE FROM forge.push_subscriptions WHERE endpoint=$1 AND user_id=$2", [endpoint, identify(context).userId]);
  return { subscribed: false };
}

// ---------- Scheduler ----------

interface Waiting { id: string; subscriptionId: string; title: string; body: string | null; href: string | null; tag: string; attempts: number; endpoint: string; p256dh: string; auth: string }

/** Writes the nightly summaries that are due, then sends waiting alerts. Called by the Worker's two-minute run. */
export async function runNotifications(context: Context): Promise<{ summaries: number; alerts: number }> {
  const made = await context.db.one<{ n: number }>("SELECT forge.create_daily_summaries() AS n");
  return { summaries: made?.n ?? 0, alerts: await sendAlerts(context) };
}

/** Sends the oldest waiting alerts, at most a small number so one request stays inside the Worker's limits. */
export async function sendAlerts(context: Context): Promise<number> {
  // Moving the next try forward before sending means two runs can never send the same alert twice.
  const waiting = await context.db.rows<Waiting>(`
    WITH due AS (SELECT id FROM forge.push_outbox WHERE next_attempt_at<=now() ORDER BY id LIMIT ${PUSHES_PER_RUN} FOR UPDATE SKIP LOCKED),
    claimed AS (UPDATE forge.push_outbox o SET attempts=attempts+1,next_attempt_at=now()+attempts*interval '10 minutes'+interval '5 minutes'
      FROM due WHERE o.id=due.id RETURNING o.*)
    SELECT c.id::text,c.subscription_id AS "subscriptionId",c.title,c.body,c.href,c.tag,c.attempts,s.endpoint,s.p256dh,s.auth
    FROM claimed c JOIN forge.push_subscriptions s ON s.id=c.subscription_id ORDER BY c.id
  `);
  if (!waiting.length) return 0;
  const keys = await pushKeys(context);
  const signed = new Map<string, string>();
  const results = await Promise.all(waiting.map(async (item) => {
    const origin = new URL(item.endpoint).origin;
    if (!signed.has(origin)) signed.set(origin, pushAuthorization(keys, item.endpoint, keys.contact));
    return { item, outcome: await sendPush(item, { title: item.title, body: item.body, href: item.href, tag: item.tag }, signed.get(origin)!) };
  }));
  const gone = results.filter((r) => r.outcome === "gone").map((r) => r.item.subscriptionId);
  const finished = results.filter((r) => r.outcome === "sent" || r.item.attempts >= MAX_ATTEMPTS).map((r) => r.item.id);
  if (gone.length) await context.db.rows("DELETE FROM forge.push_subscriptions WHERE id=ANY($1::text[])", [gone]);
  if (finished.length) await context.db.rows("DELETE FROM forge.push_outbox WHERE id=ANY($1::bigint[])", [finished]);
  return results.filter((r) => r.outcome === "sent").length;
}

export const notificationRoutes: Route[] = [
  { method: "GET", path: "/notifications", access: management, handler: list },
  { method: "POST", path: "/notifications/read", access: management, handler: markRead },
  { method: "GET", path: "/notifications/settings", access: management, handler: getSettings },
  { method: "PUT", path: "/notifications/settings", access: management, handler: putSettings },
  { method: "GET", path: "/notifications/{id}", access: management, handler: get },
  { method: "GET", path: "/push/key", access: "session", handler: publicKey },
  { method: "POST", path: "/push/subscriptions", access: "session", handler: subscribe },
  { method: "POST", path: "/push/subscriptions/remove", access: "session", handler: unsubscribe },
];
