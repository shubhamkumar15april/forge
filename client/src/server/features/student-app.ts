import "server-only";
import { management, staff } from "../domain/access";
import { gymDay } from "../domain/dates";
import { boolean as bool, choice, instant, integer, json, object, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { mediaStore } from "../platform/r2";
import { audit } from "../services/audit";
import { branch } from "./branches";
import { brandProjection } from "./branding";
import { refreshRooms } from "../platform/chat-rooms";
import { itemSyncSql } from "./student-app-items";
import { studentAppMediaRoutes } from "./student-app-media";
import { bookingSyncSql, leaveSyncSql, slotSyncSql } from "./student-app-slots";
import { courseSyncSql, myCourseSyncSql } from "./course-sales";
import { meetingSyncSql } from "./meetings";
import { aimSql, ownMedia, ref, student } from "./student-app-shared";
import {
  ACADEMY_GROUP, APP_SCREENS, BACKGROUND_KEYS, GROUP_ID, MAX_GROUP_RULES, CARD_STYLES, CARD_TYPES, CHAT_MEDIA, ENTRANCES, FONTS, LINK_ICONS, MAX_MENU_ITEMS, MENU_ICONS, SECTION_TYPES, SPEEDS, TEXT_SIZES, THEMES, UPI_ID,
  defaultSettings, isAnimationRef, isButtonTarget, isImageRef, isLinkUrl, normalizeExtras, normalizeSettings, type AppSettings,
} from "../../lib/student-app/config";

/*
 * Phase 3: the student app.
 *
 * Staff write settings, banners and events; the app reads everything through one
 * call, GET /app/sync, in one SQL statement. The app sends the hash of each part
 * it already holds and only changed parts leave the database, so opening an
 * up-to-date app costs one tiny request.
 */

const MAX_BANNERS = 30;
const MAX_LIVE_EVENTS = 60;

// ---------- Input ----------

export function settingsInput(body: Data): AppSettings {
  if (!Array.isArray(body.sections) || body.sections.length > SECTION_TYPES.length) invalid("sections must be a list.");
  const types = SECTION_TYPES.map((s) => s.type);
  const seen = new Set<string>();
  const sections = body.sections.map((item) => {
    const row = item as Data | null;
    const type = choice(row?.type, "section type", types);
    if (seen.has(type)) invalid("Each section can be used once.");
    seen.add(type);
    return { type, visible: bool(row?.visible, "visible"), title: optional(row?.title, "Section title", 40) ?? "" };
  });
  if (!Array.isArray(body.cards) || body.cards.length > CARD_TYPES.length) invalid("cards must be a list.");
  const cardKeys = CARD_TYPES.map((c) => c.key);
  const cards = body.cards.map((item) => {
    const row = item as Data | null;
    return { key: choice(row?.key, "card", cardKeys), visible: bool(row?.visible, "visible"), label: string(row?.label, "Card name", 24) };
  });
  if (new Set(cards.map((c) => c.key)).size !== cards.length) invalid("Each card can be used once.");
  if (!Array.isArray(body.menu) || body.menu.length > MAX_MENU_ITEMS) invalid(`Keep at most ${MAX_MENU_ITEMS} lines in the side menu.`);
  const menu = body.menu.map((item) => {
    const row = item as Data | null;
    const target = string(row?.target, "Menu address", 600);
    if (!APP_SCREENS.some((s) => `screen:${s.key}` === target) && !isLinkUrl(target)) invalid("Menu links must start with https://, tel: or mailto:.");
    return { target, label: string(row?.label, "Menu name", 24), icon: choice(row?.icon, "icon", MENU_ICONS), visible: bool(row?.visible, "visible") };
  });
  const look = (body.look ?? {}) as Data;
  const motion = (body.motion ?? {}) as Data;
  const animation = (value: unknown, field: string) =>
    ref(value, field, isAnimationRef, "Choose an animation from the list, upload one, or paste a lottie.host link.");
  if (!Array.isArray(body.links) || body.links.length > 8) invalid("Add at most 8 quick links.");
  const links = body.links.map((item) => {
    const row = item as Data | null;
    const url = string(row?.url, "Link address", 600);
    if (!isLinkUrl(url)) invalid("Links must start with https://, tel: or mailto:.");
    return { label: string(row?.label, "Link name", 24), icon: choice(row?.icon, "icon", LINK_ICONS), url };
  });
  const extras = object(body.extras);
  const pay = object(extras.pay);
  const chat = object(extras.chat);
  const students = object(chat.students);
  const upiId = optional(pay.upiId, "UPI ID", 100);
  if (upiId && !UPI_ID.test(upiId)) invalid("The UPI ID looks like name@bank, for example academy@okaxis.");
  const groups = Object.entries(object(chat.groups ?? {}));
  if (groups.length > MAX_GROUP_RULES) invalid(`Set your own photo and video rules for at most ${MAX_GROUP_RULES} groups.`);
  return normalizeSettings({
    sections, cards, menu, links,
    extras: {
      pay: { upiId, payee: optional(pay.payee, "Name on the UPI account", 60), note: optional(pay.note, "Payment note", 300) },
      chat: {
        students: Object.fromEntries(CHAT_MEDIA.map(({ key, label }) => [key, bool(students[key], label)])),
        groups: Object.fromEntries(groups.map(([groupId, value]) => {
          if (!GROUP_ID.test(groupId)) invalid("Invalid chat group.");
          const rule = object(value);
          return [groupId, { pictures: bool(rule.pictures, "Photos"), videos: bool(rule.videos, "Videos") }];
        })),
        academyGroup: bool(chat.academyGroup, "academyGroup"),
      },
      leave: { note: optional(object(extras.leave).note, "Leave note", 300) },
    },
    look: { theme: choice(look.theme, "theme", THEMES), cards: choice(look.cards, "card colours", CARD_STYLES), font: choice(look.font, "lettering", FONTS), size: choice(look.size, "text size", TEXT_SIZES) },
    motion: {
      entrance: choice(motion.entrance, "entrance", ENTRANCES),
      speed: choice(motion.speed, "speed", SPEEDS),
      opening: animation(motion.opening, "opening"),
      celebrate: animation(motion.celebrate, "celebrate"),
      bannerSeconds: integer(motion.bannerSeconds, "bannerSeconds", 0, 30),
    },
  });
}

async function audience(context: Context, body: Data, current?: { audience: string; audienceId: string | null }) {
  if (body.audience === undefined && current) return { audience: current.audience, audienceId: current.audienceId };
  const kind = choice(body.audience ?? "all", "audience", ["all", "batch", "style"]);
  if (kind === "all") return { audience: kind, audienceId: null };
  const audienceId = string(body.audienceId, "audienceId", 64);
  const table = kind === "batch" ? "batches" : "dance_styles";
  if (!await context.db.one(`SELECT 1 FROM forge.${table} WHERE id=$1 AND branch_id=$2`, [audienceId, identify(context).branchId])) {
    missing(kind === "batch" ? "Batch not found." : "Dance style not found.");
  }
  return { audience: kind, audienceId };
}

// ---------- Settings ----------

type SettingsRow = { sections: unknown; cards: unknown; menu: unknown; look: unknown; motion: unknown; links: unknown; extras: unknown; version: number };

/** The same rules always give the same text, whatever order the database returns the groups in. */
const chatKey = (chat: AppSettings["extras"]["chat"]) => JSON.stringify({ ...chat, groups: Object.entries(chat.groups).sort(([a], [b]) => a.localeCompare(b)) });

async function putSettings(context: Context) {
  const a = identify(context);
  const next = settingsInput(await json(context, 32_768));
  for (const value of [next.motion.opening, next.motion.celebrate]) ownMedia(context, value);
  let chatChanged = false;
  const result = await context.db.transaction(async () => {
    const current = await context.db.one<{ version: number; upiId: string | null; chat: unknown }>("SELECT version,extras->'pay'->>'upiId' AS \"upiId\",extras->'chat' AS chat FROM forge.app_settings WHERE branch_id=$1 FOR UPDATE", [a.branchId]);
    chatChanged = chatKey(normalizeExtras({ chat: current?.chat }).chat) !== chatKey(next.extras.chat);
    matchVersion(context, current?.version ?? 0);
    const saved = await context.db.one<{ version: number }>(`
      INSERT INTO forge.app_settings (branch_id,sections,motion,links,cards,menu,look,extras,version,updated_by,updated_at)
      VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,1,$5,now())
      ON CONFLICT (branch_id) DO UPDATE SET sections=excluded.sections,motion=excluded.motion,links=excluded.links,
        cards=excluded.cards,menu=excluded.menu,look=excluded.look,extras=excluded.extras,
        version=forge.app_settings.version+1,updated_by=excluded.updated_by,updated_at=now()
        WHERE forge.app_settings.version=$6
      RETURNING version
    `, [a.branchId, JSON.stringify(next.sections), JSON.stringify(next.motion), JSON.stringify(next.links), a.userId, current?.version ?? 0,
      JSON.stringify(next.cards), JSON.stringify(next.menu), JSON.stringify(next.look), JSON.stringify(next.extras)]);
    if (!saved) conflict("Someone else saved the app design first. Reload and try again.");
    await audit(context, "student_app.design_saved", "app_settings", a.branchId, {
      version: saved.version,
      // Where students send money: worth its own line in the audit log.
      ...((current?.upiId ?? null) === next.extras.pay.upiId ? {} : { upiIdFrom: current?.upiId ?? null, upiIdTo: next.extras.pay.upiId }),
    });
    etag(context, saved.version);
    return { ...next, version: saved.version };
  });
  // Open chats pick up the new sending rules.
  if (chatChanged) {
    const batches = await context.db.rows<{ id: string }>(`SELECT id FROM (SELECT id,created_at FROM forge.batches WHERE branch_id=$1 AND status<>'archived'
      UNION ALL SELECT id,created_at FROM forge.chat_groups WHERE branch_id=$1 AND archived_at IS NULL) g ORDER BY created_at DESC LIMIT 44`, [a.branchId]);
    await refreshRooms(a.branchId, [ACADEMY_GROUP, ...batches.map((row) => row.id)]);
  }
  return result;
}

// ---------- Banners ----------

type Banner = {
  id: string; title: string; body: string | null; imageRef: string | null; background: string; animationRef: string | null;
  buttonLabel: string | null; buttonTarget: string | null; audience: string; audienceId: string | null;
  startsAt: Date; endsAt: Date | null; sortOrder: number; status: string; pictureOnly: boolean; version: number;
};
const bannerFields = `id,title,body,image_ref AS "imageRef",picture_only AS "pictureOnly",background,animation_ref AS "animationRef",button_label AS "buttonLabel",
  button_target AS "buttonTarget",audience,audience_id AS "audienceId",starts_at AS "startsAt",ends_at AS "endsAt",
  sort_order AS "sortOrder",status,version`;

async function writeBanner(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 16_384);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Banner>(
      `SELECT ${bannerFields} FROM forge.app_banners WHERE id=$1 AND branch_id=$2 FOR UPDATE`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Banner not found.");
    if (existing) matchVersion(context, existing.version);
    else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.app_banners WHERE branch_id=$1", [a.branchId]);
      if ((count?.n ?? 0) >= MAX_BANNERS) conflict(`Keep at most ${MAX_BANNERS} banners. Delete old ones first.`);
    }
    const pick = <T,>(key: keyof Banner, parse: (value: unknown) => T, fallback: T): T =>
      body[key] === undefined ? (existing ? existing[key] as T : fallback) : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Title", 80), ""),
      body: pick("body", (v) => optional(v, "Text", 240), null as string | null),
      imageRef: pick("imageRef", (v) => ownMedia(context, ref(v, "Picture", isImageRef, "Picture must be an https link or an uploaded picture.")), null as string | null),
      background: pick("background", (v) => choice(v, "background", BACKGROUND_KEYS) as string, "brand"),
      animationRef: pick("animationRef", (v) => ownMedia(context, ref(v, "Animation", isAnimationRef, "Choose an animation from the list, upload one, or paste a lottie.host link.")), null as string | null),
      buttonLabel: pick("buttonLabel", (v) => optional(v, "Button text", 24), null as string | null),
      buttonTarget: pick("buttonTarget", (v) => ref(v, "Button link", isButtonTarget, "The button must open an app screen, an event, or a link that starts with https://, tel: or mailto:."), null as string | null),
      startsAt: pick("startsAt", (v) => new Date(instant(v, "Start")), new Date()),
      endsAt: pick("endsAt", (v) => (v == null || v === "" ? null : new Date(instant(v, "End"))), null as Date | null),
      sortOrder: pick("sortOrder", (v) => integer(v, "sortOrder", 0, 1000), 0),
      status: pick("status", (v) => choice(v, "status", ["draft", "published"]) as string, "draft"),
      pictureOnly: pick("pictureOnly", (v) => bool(v, "pictureOnly"), false),
    };
    if (!next.title) invalid("Title is required.");
    if (next.pictureOnly && !next.imageRef) invalid("Add the picture first, or turn off “Show only the picture”.");
    // On a picture-only banner the whole picture is the button, so it needs no text.
    if (next.pictureOnly) next.buttonLabel = null;
    else if (!next.buttonLabel !== !next.buttonTarget) invalid("A button needs both its text and where it goes.");
    if (next.endsAt && next.endsAt <= next.startsAt) invalid("The banner must end after it starts.");
    const target = await audience(context, body, existing);
    if (next.buttonTarget?.startsWith("event:")
      && !await context.db.one("SELECT 1 FROM forge.app_events WHERE id=$1 AND branch_id=$2", [next.buttonTarget.slice(6), a.branchId])) missing("Event not found.");
    const bannerId = existing?.id ?? id("ban");
    const columns = {
      title: next.title, body: next.body, image_ref: next.imageRef, background: next.background, animation_ref: next.animationRef,
      button_label: next.buttonLabel, button_target: next.buttonTarget, audience: target.audience, audience_id: target.audienceId,
      starts_at: next.startsAt, ends_at: next.endsAt, sort_order: next.sortOrder, status: next.status, picture_only: next.pictureOnly,
    };
    await save(context, "app_banners", bannerId, columns, Boolean(existing));
    await audit(context, `app_banner.${existing ? "updated" : "created"}`, "app_banner", bannerId, { title: next.title, status: next.status });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    const result = { id: bannerId, ...next, ...target, version };
    return existing ? result : created(context, "/app/content", result);
  });
}

/** Inserts or updates one branch-owned row. Column names come from the code above, never from the request. */
async function save(context: Context, table: "app_banners" | "app_events", rowId: string, columns: Record<string, unknown>, exists: boolean) {
  const a = identify(context);
  if (!exists) {
    await insert(context.db, table, { id: rowId, branch_id: a.branchId, ...columns, version: 1, created_by: a.userId, created_at: new Date() });
    return;
  }
  const names = Object.keys(columns);
  await context.db.rows(
    `UPDATE forge.${table} SET ${names.map((name, i) => `${name}=$${i + 3}`).join(",")},version=version+1 WHERE id=$1 AND branch_id=$2`,
    [rowId, a.branchId, ...Object.values(columns)],
  );
}

async function remove(context: Context, table: "app_banners" | "app_events", entity: string, label: string) {
  const a = identify(context);
  return context.db.transaction(async () => {
    const row = await context.db.one<{ title: string }>(`DELETE FROM forge.${table} WHERE id=$1 AND branch_id=$2 RETURNING title`, [context.params.id, a.branchId]);
    if (!row) missing(`${label} not found.`);
    await audit(context, `${entity}.deleted`, entity, context.params.id ?? "", { title: row.title });
    return { deleted: true };
  });
}

// ---------- Events ----------

type EventRow = {
  id: string; title: string; description: string | null; venue: string | null; imageRef: string | null; background: string;
  animationRef: string | null; audience: string; audienceId: string | null; startsAt: Date; endsAt: Date; repliesOpen: boolean;
  status: string; version: number;
};
const eventFields = `id,title,description,venue,image_ref AS "imageRef",background,animation_ref AS "animationRef",audience,
  audience_id AS "audienceId",starts_at AS "startsAt",ends_at AS "endsAt",replies_open AS "repliesOpen",status,version`;

async function writeEvent(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 16_384);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<EventRow>(
      `SELECT ${eventFields} FROM forge.app_events WHERE id=$1 AND branch_id=$2 FOR UPDATE`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Event not found.");
    if (existing) matchVersion(context, existing.version);
    else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.app_events WHERE branch_id=$1 AND ends_at>now()", [a.branchId]);
      if ((count?.n ?? 0) >= MAX_LIVE_EVENTS) conflict(`Keep at most ${MAX_LIVE_EVENTS} upcoming events.`);
    }
    const pick = <T,>(key: keyof EventRow, parse: (value: unknown) => T, fallback: T): T =>
      body[key] === undefined ? (existing ? existing[key] as T : fallback) : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Title", 120), ""),
      description: pick("description", (v) => optional(v, "Details", 2000), null as string | null),
      venue: pick("venue", (v) => optional(v, "Venue", 160), null as string | null),
      imageRef: pick("imageRef", (v) => ownMedia(context, ref(v, "Picture", isImageRef, "Picture must be an https link or an uploaded picture.")), null as string | null),
      background: pick("background", (v) => choice(v, "background", BACKGROUND_KEYS) as string, "brand"),
      animationRef: pick("animationRef", (v) => ownMedia(context, ref(v, "Animation", isAnimationRef, "Choose an animation from the list, upload one, or paste a lottie.host link.")), null as string | null),
      startsAt: pick("startsAt", (v) => new Date(instant(v, "Start")), new Date(NaN)),
      endsAt: pick("endsAt", (v) => new Date(instant(v, "End")), new Date(NaN)),
      repliesOpen: pick("repliesOpen", (v) => bool(v, "repliesOpen"), true),
      status: pick("status", (v) => choice(v, "status", ["draft", "published", "cancelled"]) as string, "draft"),
    };
    if (!next.title) invalid("Title is required.");
    if (Number.isNaN(+next.startsAt) || Number.isNaN(+next.endsAt)) invalid("Choose when the event starts and ends.");
    if (next.endsAt <= next.startsAt) invalid("The event must end after it starts.");
    const target = await audience(context, body, existing);
    const eventId = existing?.id ?? id("evt");
    await save(context, "app_events", eventId, {
      title: next.title, description: next.description, venue: next.venue, image_ref: next.imageRef, background: next.background,
      animation_ref: next.animationRef, audience: target.audience, audience_id: target.audienceId, starts_at: next.startsAt,
      ends_at: next.endsAt, replies_open: next.repliesOpen, status: next.status,
    }, Boolean(existing));
    await audit(context, `app_event.${existing ? "updated" : "created"}`, "app_event", eventId, { title: next.title, status: next.status });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    const result = { id: eventId, ...next, ...target, version };
    return existing ? result : created(context, "/app/content", result);
  });
}

async function eventReplies(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  if (!await context.db.one("SELECT 1 FROM forge.app_events WHERE id=$1 AND branch_id=$2", [context.params.id, a.branchId])) missing("Event not found.");
  const items = await context.db.rows(`
    SELECT m.id AS "memberId",m.member_code AS "memberCode",m.first_name AS "firstName",m.last_name AS "lastName",
      r.going,r.updated_at AS "updatedAt"
    FROM forge.app_event_replies r JOIN forge.members m ON m.id=r.member_id
    WHERE r.event_id=$1 AND r.branch_id=$2 AND m.status<>'anonymized' ORDER BY r.going DESC,m.first_name,m.last_name LIMIT 1000
  `, [context.params.id, a.branchId]);
  return { items };
}

// ---------- Admin read ----------

async function content(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const settings = await context.db.one<SettingsRow>("SELECT sections,cards,menu,look,motion,links,extras,version FROM forge.app_settings WHERE branch_id=$1", [a.branchId]);
  const banners = await context.db.rows(`SELECT ${bannerFields} FROM forge.app_banners WHERE branch_id=$1 ORDER BY sort_order,created_at DESC LIMIT ${MAX_BANNERS}`, [a.branchId]);
  const events = await context.db.rows(`
    SELECT ${eventFields},(SELECT count(*)::int FROM forge.app_event_replies r WHERE r.event_id=e.id AND r.going) AS "goingCount"
    FROM forge.app_events e WHERE branch_id=$1 AND ends_at>now()-interval '90 days' ORDER BY (ends_at>now()) DESC,starts_at LIMIT 100
  `, [a.branchId]);
  return {
    settings: { ...(settings ? normalizeSettings(settings) : defaultSettings()), version: settings?.version ?? 0 },
    banners, events, uploadsReady: mediaStore() !== null,
  };
}

// ---------- Student side ----------

/** A banner or event is for this student when it is for everyone, their batch or their style. */
const forStudent = (alias: string) => `(${alias}.audience='all'
  OR (${alias}.audience='batch' AND ${alias}.audience_id IN (SELECT batch_id FROM mine))
  OR (${alias}.audience='style' AND ${alias}.audience_id IN (SELECT style_id FROM mine)))`;

// $1 branch, $2 student, $3 branch day, $4 brand version, $5 content hash, $6 personal hash
const syncSql = `
  WITH ${aimSql}, content AS MATERIALIZED (
    SELECT jsonb_build_object(
      'settings',(SELECT jsonb_build_object('sections',sections,'cards',cards,'menu',menu,'look',look,'motion',motion,'links',links,'extras',extras) FROM forge.app_settings WHERE branch_id=$1),
      'banners',coalesce((SELECT jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'body',b.body,'imageRef',b.image_ref,
          'background',b.background,'animationRef',b.animation_ref,'buttonLabel',b.button_label,'buttonTarget',b.button_target,
          'pictureOnly',b.picture_only,
          'startsAt',b.starts_at,'endsAt',b.ends_at) ORDER BY b.sort_order,b.created_at DESC)
        FROM forge.app_banners b WHERE b.branch_id=$1 AND b.status='published' AND (b.ends_at IS NULL OR b.ends_at>now())
          AND b.starts_at<now()+interval '14 days' AND ${forStudent("b")}),'[]'),
      'events',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'description',e.description,'venue',e.venue,
          'imageRef',e.image_ref,'background',e.background,'animationRef',e.animation_ref,'startsAt',e.starts_at,'endsAt',e.ends_at,
          'repliesOpen',e.replies_open,'status',e.status) ORDER BY e.starts_at,e.id)
        FROM forge.app_events e WHERE e.branch_id=$1 AND e.status IN ('published','cancelled') AND e.ends_at>now() AND ${forStudent("e")}),'[]'),
      'announcements',coalesce((SELECT jsonb_agg(t ORDER BY t."publishAt" DESC) FROM (
        SELECT id,title,body,publish_at AS "publishAt",expires_at AS "expiresAt" FROM forge.announcements
        WHERE branch_id=$1 AND audience='members' AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now())
        ORDER BY publish_at DESC LIMIT 20) t),'[]'),
      'items',${itemSyncSql},
      'slots',${slotSyncSql},
      'courses',${courseSyncSql}
    ) AS body
  ), me AS MATERIALIZED (
    SELECT jsonb_build_object(
      'student',(SELECT jsonb_build_object('id',m.id,'code',m.member_code,'firstName',m.first_name,'lastName',m.last_name,
        'phone',m.phone,'email',m.email,'accessStatus',forge.member_access_status($1,$2,$3)) FROM forge.members m
        WHERE m.id=$2 AND m.branch_id=$1 AND m.status<>'anonymized'),
      'branch',(SELECT jsonb_build_object('name',name,'timeZone',time_zone,'currency',currency) FROM forge.branches WHERE id=$1),
      'enrolments',coalesce((SELECT jsonb_agg(t ORDER BY t."startDate" DESC) FROM (
        SELECT s.id,p.name AS plan,s.start_date AS "startDate",s.end_date AS "endDate",s.status,s.currency,
          coalesce(f.total,s.price_minor) AS "totalMinor",coalesce(f.paid,0) AS "paidMinor" FROM forge.memberships s
        JOIN forge.plan_versions v ON v.id=s.plan_version_id JOIN forge.plans p ON p.id=v.plan_id
        LEFT JOIN LATERAL (SELECT sum(i.total_minor) AS total,sum((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id)) AS paid
          FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.membership_id=s.id AND i.status<>'void') f ON true
        WHERE s.branch_id=$1 AND s.member_id=$2 ORDER BY s.start_date DESC LIMIT 6) t),'[]'),
      'invoices',coalesce((SELECT jsonb_agg(t ORDER BY t."issueDate" DESC,t.id) FROM (
        SELECT i.id,i.number,i.status,i.issue_date AS "issueDate",i.due_date AS "dueDate",i.total_minor AS "totalMinor",i.currency,
          i.total_minor-coalesce((SELECT sum(amount_minor) FROM forge.payment_allocations WHERE invoice_id=i.id),0) AS "dueMinor",
          EXISTS (SELECT 1 FROM forge.course_orders o WHERE o.invoice_id=i.id) AS course
        FROM forge.invoices i WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void' ORDER BY i.issue_date DESC,i.id LIMIT 24) t),'[]'),
      'batches',coalesce((SELECT jsonb_agg(t ORDER BY t.name) FROM (
        SELECT b.id,b.name,s.name AS style,s.color,l.name AS level,b.weekdays,to_char(b.start_time,'HH24:MI') AS "startTime",
          b.duration_minutes AS "durationMinutes",b.room,(SELECT string_agg(tr.name, ', ' ORDER BY bi.position) FROM forge.batch_instructors bi
            JOIN forge.trainers tr ON tr.id=bi.trainer_id WHERE bi.batch_id=b.id) AS instructor
        FROM mine JOIN forge.batches b ON b.id=mine.batch_id JOIN forge.dance_styles s ON s.id=b.style_id
        LEFT JOIN forge.dance_levels l ON l.id=b.level_id) t),'[]'),
      'chats',coalesce((SELECT jsonb_agg(t ORDER BY t.name,t.id) FROM (
        SELECT b.id,b.name FROM forge.chat_members cm JOIN forge.batches b ON b.id=cm.batch_id
        WHERE cm.member_id=$2 AND cm.branch_id=$1 AND b.status<>'archived'
        UNION ALL SELECT g.id,g.name FROM forge.chat_members cm JOIN forge.chat_groups g ON g.id=cm.batch_id
        WHERE cm.member_id=$2 AND cm.branch_id=$1 AND g.archived_at IS NULL) t),'[]'),
      'classes',coalesce((SELECT jsonb_agg(t ORDER BY t."startsAt",t.id) FROM (
        SELECT c.id,c.name,c.starts_at AS "startsAt",c.ends_at AS "endsAt",c.status,c.location AS room,c.delivery_mode AS mode,
          c.meeting_url AS "meetingUrl",tr.name AS instructor,bk.status AS booking,c.batch_id AS "batchId"
        FROM forge.classes c LEFT JOIN forge.trainers tr ON tr.id=c.trainer_id
        LEFT JOIN forge.bookings bk ON bk.class_id=c.id AND bk.member_id=$2 AND bk.status IN ('booked','waitlisted')
        WHERE c.branch_id=$1 AND c.ends_at>now() AND c.starts_at<now()+interval '14 days'
          AND (bk.id IS NOT NULL OR c.batch_id IN (SELECT batch_id FROM mine))
        ORDER BY c.starts_at,c.id LIMIT 40) t),'[]'),
      'attendance',coalesce((SELECT jsonb_agg(t.day ORDER BY t.day DESC) FROM (
        SELECT DISTINCT gym_day AS day FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY gym_day DESC LIMIT 92) t),'[]'),
      'replies',coalesce((SELECT jsonb_object_agg(r.event_id,r.going) FROM forge.app_event_replies r
        JOIN forge.app_events e ON e.id=r.event_id WHERE r.member_id=$2 AND r.branch_id=$1 AND e.ends_at>now()),'{}'),
      'payments',coalesce((SELECT jsonb_agg(t ORDER BY t."paidAt" DESC) FROM (
        SELECT p.id,p.amount_minor::float8 AS "amountMinor",p.currency,p.method,p.gateway_method AS "gatewayMethod",p.received_at AS "paidAt",
          coalesce((SELECT sum(amount_minor)::float8 FROM forge.refunds WHERE payment_id=p.id),0) AS "refundedMinor"
        FROM forge.payments p WHERE p.branch_id=$1 AND p.member_id=$2 ORDER BY p.received_at DESC,p.id LIMIT 10) t),'[]'),
      'online',(SELECT jsonb_build_object('pay',coalesce((config_json->>'studentPay')::bool,false),'autopay',coalesce((config_json->>'autopay')::bool,false))
        FROM forge.provider_connectors WHERE branch_id=$1 AND category='payment' AND provider='razorpay' AND enabled AND key_secret_ciphertext IS NOT NULL),
      'autopay',(SELECT jsonb_build_object('status',a.status,'url',CASE WHEN a.status='created' THEN a.short_url END,'amountMinor',a.amount_minor,
          'currency',a.currency,'nextChargeAt',a.next_charge_at,'updatedAt',a.updated_at) FROM forge.autopay_mandates a
        WHERE a.branch_id=$1 AND a.member_id=$2 AND a.status IN ('created','active','pending','halted','paused')),
      'bookings',${bookingSyncSql},
      'leave',${leaveSyncSql},
      'courses',${myCourseSyncSql},
      'meetings',${meetingSyncSql}
    ) AS body
  ), hashes AS (SELECT md5((SELECT body FROM content)::text) AS content,md5((SELECT body FROM me)::text) AS me)
  SELECT h.content AS "contentHash",CASE WHEN h.content IS DISTINCT FROM $5 THEN (SELECT body FROM content) END AS content,
    h.me AS "meHash",CASE WHEN h.me IS DISTINCT FROM $6 THEN (SELECT body FROM me) END AS me,
    (SELECT version FROM forge.brand_settings WHERE id=1) AS "brandVersion",
    (SELECT to_jsonb(r)-'version'-'updatedAt' FROM (SELECT ${brandProjection} FROM forge.brand_settings WHERE id=1) r
      WHERE r.version IS DISTINCT FROM $4::int) AS brand
  FROM hashes h`;

type SyncRow = {
  contentHash: string; content: Record<string, unknown> | null; meHash: string; me: Record<string, unknown> | null;
  brandVersion: number | null; brand: Record<string, unknown> | null;
};

/** `have=brand.3,content.<md5>,me.<md5>`: what the app already holds. Anything unreadable counts as "nothing". */
export function parseHave(raw: string | null) {
  const have: Record<string, string> = {};
  for (const part of (raw ?? "").slice(0, 200).split(",")) {
    const match = /^(brand|content|me)\.([a-f0-9]{1,32})$/.exec(part.trim());
    if (match) have[match[1]!] = match[2]!;
  }
  return { brand: /^\d{1,9}$/.test(have.brand ?? "") ? Number(have.brand) : null, content: have.content ?? null, me: have.me ?? null };
}

async function sync(context: Context) {
  queryKeys(context, ["have"]);
  const { branchId, memberId } = student(context);
  const have = parseHave(context.query.get("have"));
  const b = await branch(context);
  const row = await context.db.one<SyncRow>(syncSql, [branchId, memberId, gymDay(b.timeZone), have.brand, have.content, have.me]);
  if (!row || (row.me && !row.me.student)) missing("Student not found.");
  return {
    serverTime: new Date(),
    ...(row.brand ? { brand: { hash: String(row.brandVersion), data: row.brand } } : {}),
    ...(row.content ? { content: { hash: row.contentHash, data: { ...row.content, settings: normalizeSettings(row.content.settings) } } } : {}),
    ...(row.me ? { me: { hash: row.meHash, data: row.me } } : {}),
  };
}

/** Saves "I'm coming". Sending the same answer again is harmless, so the app may retry after being offline. */
async function reply(context: Context) {
  const { branchId, memberId } = student(context);
  const going = bool((await json(context, 1_024)).going, "going");
  return context.db.transaction(async () => {
    const event = await context.db.one<{ repliesOpen: boolean; status: string; ended: boolean }>(`
      WITH mine AS (SELECT b.id AS batch_id,b.style_id FROM forge.batch_members bm JOIN forge.batches b ON b.id=bm.batch_id
        WHERE bm.member_id=$3 AND bm.branch_id=$2 AND bm.left_on IS NULL)
      SELECT e.replies_open AS "repliesOpen",e.status,e.ends_at<=now() AS ended FROM forge.app_events e
      WHERE e.id=$1 AND e.branch_id=$2 AND e.status<>'draft' AND ${forStudent("e")} FOR SHARE OF e
    `, [context.params.id, branchId, memberId]);
    if (!event) missing("Event not found.");
    if (event.status !== "published" || event.ended || !event.repliesOpen) conflict("Replies for this event are closed.", "replies-closed");
    await context.db.rows(`
      INSERT INTO forge.app_event_replies (event_id,member_id,branch_id,going,updated_at) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (event_id,member_id) DO UPDATE SET going=excluded.going,updated_at=now()
    `, [context.params.id, memberId, branchId, going]);
    return { eventId: context.params.id, going };
  });
}

export const studentAppRoutes: Route[] = [
  { method: "GET", path: "/app/content", access: management, handler: content },
  { method: "PUT", path: "/app/settings", access: management, handler: putSettings },
  { method: "POST", path: "/app/banners", access: management, handler: (context) => writeBanner(context, false) },
  { method: "PATCH", path: "/app/banners/{id}", access: management, handler: (context) => writeBanner(context, true) },
  { method: "DELETE", path: "/app/banners/{id}", access: management, handler: (context) => remove(context, "app_banners", "app_banner", "Banner") },
  { method: "POST", path: "/app/events", access: management, handler: (context) => writeEvent(context, false) },
  { method: "PATCH", path: "/app/events/{id}", access: management, handler: (context) => writeEvent(context, true) },
  { method: "DELETE", path: "/app/events/{id}", access: management, handler: (context) => remove(context, "app_events", "app_event", "Event") },
  { method: "GET", path: "/app/events/{id}/replies", access: staff, handler: eventReplies },
  { method: "PUT", path: "/app/events/{id}/reply", access: ["member"], handler: reply },
  ...studentAppMediaRoutes,
  { method: "GET", path: "/app/sync", access: ["member"], handler: sync },
];
