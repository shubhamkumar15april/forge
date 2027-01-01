import "server-only";
import { management } from "../domain/access";
import { boolean as bool, choice, instant, integer, json, object, optional, queryKeys, string, type Data } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { ownMedia, ref, studentNames, targetsInput } from "./student-app-shared";
import { BACKGROUND_KEYS, ITEM_KINDS, isButtonTarget, isImageRef, isVideoRef, isWebLink, type ItemKind, type PlanSection } from "../../lib/student-app/config";

/*
 * Shout outs, practice plans, diet plans, videos and notifications. They share
 * one table and one form of targeting; `data` holds the part only one kind has.
 */

/** Per kind and branch. */
const MAX_ITEMS = 200;
/** Newest first, per kind, on one student's phone. */
const MAX_ON_PHONE = 60;

type ItemData = {
  people?: { memberId: string; note: string | null }[]; ranked?: boolean;
  sections?: PlanSection[];
  group?: string | null;
};
type Item = {
  id: string; kind: ItemKind; title: string; body: string | null; imageRef: string | null; background: string; link: string | null;
  data: ItemData; targets: string[]; startsAt: Date; endsAt: Date | null; status: string; version: number; updatedAt: Date;
};
const itemFields = `id,kind,title,body,image_ref AS "imageRef",background,link,data,targets,starts_at AS "startsAt",ends_at AS "endsAt",status,version,updated_at AS "updatedAt"`;

function list(value: unknown, field: string, max: number): Data[] {
  if (!Array.isArray(value) || value.length > max) invalid(`${field}: add at most ${max}.`);
  return value.map(object);
}

/** Checks the part of an item that depends on its kind and drops everything else. */
export function itemData(kind: ItemKind, value: unknown): ItemData {
  const raw = object(value ?? {});
  if (kind === "shoutout") {
    const people = list(raw.people ?? [], "Students", 10).map((row) => ({ memberId: string(row.memberId, "Student", 64), note: optional(row.note, "Note", 80) }));
    if (new Set(people.map((p) => p.memberId)).size !== people.length) invalid("Each student can be listed once.");
    return { people, ranked: bool(raw.ranked ?? false, "ranked") };
  }
  if (kind === "practice" || kind === "diet") {
    const sections = list(raw.sections ?? [], kind === "diet" ? "Meals" : "Days", 14).map((row): PlanSection => {
      const days = Array.isArray(row.days) ? [...new Set(row.days.map((day) => integer(day, "days", 1, 7)))].sort() : invalid("days must be a list.");
      return {
        heading: string(row.heading, "Heading", 60), days,
        items: list(row.items, "Lines", 25).map((line) => ({
          name: string(line.name, "Line", 120), detail: optional(line.detail, "Details", 200),
          link: ref(line.link, "Link", isWebLink, "Links in a plan must start with https://."),
        })),
      };
    });
    if (!sections.length) invalid(kind === "diet" ? "Add at least one meal." : "Add at least one day.");
    // Every student with this plan downloads it, and the table holds at most 32 KB.
    if (JSON.stringify(sections).length > 28_000) invalid("This plan is too long. Shorten the lines or split it into two plans.");
    return { sections };
  }
  return kind === "video" ? { group: optional(raw.group, "Heading", 40) } : {};
}

async function writeItem(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 65_536);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Item>(`SELECT ${itemFields} FROM forge.app_items WHERE id=$1 AND branch_id=$2 FOR UPDATE`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("This was already deleted.");
    if (existing) matchVersion(context, existing.version);
    const kind = existing?.kind ?? choice(body.kind, "kind", ITEM_KINDS);
    if (!existing) {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.app_items WHERE branch_id=$1 AND kind=$2", [a.branchId, kind]);
      if ((count?.n ?? 0) >= MAX_ITEMS) conflict(`Keep at most ${MAX_ITEMS} of these. Delete old ones first.`);
    }
    const pick = <T,>(key: keyof Item, parse: (value: unknown) => T, fallback: T): T =>
      body[key] === undefined ? (existing ? existing[key] as T : fallback) : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Title", 120), ""),
      body: pick("body", (v) => optional(v, "Text", 2000), null as string | null),
      imageRef: pick("imageRef", (v) => ownMedia(context, ref(v, "Picture", isImageRef, "Picture must be an https link or an uploaded picture.")), null as string | null),
      background: pick("background", (v) => choice(v, "background", BACKGROUND_KEYS) as string, "brand"),
      link: pick("link", (v) => (kind === "video" ? ownMedia(context, ref(v, "Video link", isVideoRef, "The video link must start with https://."))
        : ref(v, "Link", isButtonTarget, "It must open an app screen, an event, or a link that starts with https://, tel: or mailto:.")), null as string | null),
      startsAt: pick("startsAt", (v) => new Date(instant(v, "Start")), new Date()),
      endsAt: pick("endsAt", (v) => (v == null || v === "" ? null : new Date(instant(v, "End"))), null as Date | null),
      status: pick("status", (v) => choice(v, "status", ["draft", "published"]) as string, "draft"),
    };
    if (!next.title) invalid("Title is required.");
    if (kind === "video" && !next.link) invalid("Paste the video's link or upload a video.");
    if (next.endsAt && next.endsAt <= next.startsAt) invalid("It must end after it starts.");
    const data = body.data === undefined && existing ? existing.data : itemData(kind, body.data);
    const people = data.people?.map((p) => p.memberId) ?? [];
    if (body.data !== undefined && people.length && Object.keys(await studentNames(context, people)).length !== people.length) invalid("A chosen student no longer exists. Remove them and try again.");
    const targets = body.targets === undefined && existing ? existing.targets : await targetsInput(context, body.targets);
    const values = [next.title, next.body, next.imageRef, next.background, next.link, JSON.stringify(data), targets, next.startsAt, next.endsAt, next.status];
    const itemId = existing?.id ?? id("itm");
    if (existing) {
      await context.db.rows(`UPDATE forge.app_items SET title=$3,body=$4,image_ref=$5,background=$6,link=$7,data=$8::jsonb,targets=$9,starts_at=$10,ends_at=$11,status=$12,
        version=version+1,updated_at=now() WHERE id=$1 AND branch_id=$2`, [itemId, a.branchId, ...values]);
    } else {
      await insert(context.db, "app_items", {
        id: itemId, branch_id: a.branchId, kind, title: next.title, body: next.body, image_ref: next.imageRef, background: next.background, link: next.link,
        data: JSON.stringify(data), targets, starts_at: next.startsAt, ends_at: next.endsAt, status: next.status, version: 1, created_by: a.userId,
      });
    }
    await audit(context, `app_item.${existing ? "updated" : "created"}`, "app_item", itemId, { kind, title: next.title, status: next.status });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    const result = { id: itemId, kind, ...next, data, targets, version, updatedAt: new Date() };
    return existing ? result : created(context, "/app/items", result);
  });
}

async function listItems(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows<Item>(`SELECT ${itemFields} FROM forge.app_items WHERE branch_id=$1 ORDER BY kind,starts_at DESC,id LIMIT ${MAX_ITEMS * ITEM_KINDS.length}`, [identify(context).branchId]);
  const ids = items.flatMap((item) => [
    ...item.targets.filter((t) => t.startsWith("student:")).map((t) => t.slice(8)),
    ...(item.data.people ?? []).map((p) => p.memberId),
  ]);
  return { items, students: await studentNames(context, ids) };
}

/**
 * The student's items as one JSON list. Needs `aim` and $1 branch, $2 student.
 * Other students appear with their first name and last initial only.
 */
export const itemSyncSql = `coalesce((SELECT jsonb_agg(t.body ORDER BY t.kind,t.n) FROM (
        SELECT i.kind,row_number() OVER (PARTITION BY i.kind ORDER BY i.starts_at DESC,i.id) AS n,
          jsonb_build_object('id',i.id,'kind',i.kind,'title',i.title,'body',i.body,'imageRef',i.image_ref,'background',i.background,'link',i.link,
            'startsAt',i.starts_at,'endsAt',i.ends_at,'updatedAt',i.updated_at)
          ||CASE WHEN i.kind='shoutout' THEN jsonb_build_object('ranked',i.data->'ranked','people',coalesce((
              SELECT jsonb_agg(jsonb_build_object('name',m.first_name||coalesce(' '||nullif(left(m.last_name,1),'')||'.',''),'note',p.person->>'note','you',m.id=$2) ORDER BY p.place)
              FROM jsonb_array_elements(i.data->'people') WITH ORDINALITY p(person,place)
              JOIN forge.members m ON m.id=p.person->>'memberId' AND m.branch_id=$1 AND m.status<>'anonymized'),'[]'))
            WHEN i.kind IN ('practice','diet') THEN jsonb_build_object('sections',i.data->'sections')
            WHEN i.kind='video' THEN jsonb_build_object('group',i.data->'group') ELSE '{}' END AS body
        FROM forge.app_items i WHERE i.branch_id=$1 AND i.status='published' AND i.starts_at<=now() AND (i.ends_at IS NULL OR i.ends_at>now())
          AND i.targets && (SELECT t FROM aim)) t WHERE t.n<=${MAX_ON_PHONE}),'[]')`;

export const studentAppItemRoutes: Route[] = [
  { method: "GET", path: "/app/items", access: management, handler: listItems },
  { method: "POST", path: "/app/items", access: management, handler: (context) => writeItem(context, false) },
  { method: "PATCH", path: "/app/items/{id}", access: management, handler: (context) => writeItem(context, true) },
  { method: "DELETE", path: "/app/items/{id}", access: management, async handler(context) {
    const a = identify(context);
    return context.db.transaction(async () => {
      const row = await context.db.one<{ kind: string; title: string }>("DELETE FROM forge.app_items WHERE id=$1 AND branch_id=$2 RETURNING kind,title", [context.params.id, a.branchId]);
      if (!row) missing("This was already deleted.");
      await audit(context, "app_item.deleted", "app_item", context.params.id ?? "", row);
      return { deleted: true };
    });
  } },
];
