import "server-only";
import { management } from "../domain/access";
import { boolean as bool, choice, instant, integer, json, optional, queryKeys, string } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { mediaStore } from "../platform/r2";
import { audit } from "../services/audit";
import { branch } from "./branches";
import { courseVideoHandlers, purgeVideos } from "./course-videos";
import { buyCourse, checkCourse, courseStudents, giveCourse, quoteCourse, saveProgress, takeCourse, watchLesson } from "./course-sales";
import { createUpload } from "./student-app-media";
import { ownMedia, ref } from "./student-app-shared";
import { BACKGROUND_KEYS, isImageRef } from "../../lib/student-app/config";
import { cleanCode, COUPON_CODE, MAX_COURSES, MAX_LESSONS, MIN_ONLINE_MINOR } from "../../lib/courses/shared";

/*
 * Phase 6: courses. This file holds what staff write: courses, lessons and coupons.
 * Videos are in course-videos.ts; selling and watching are in course-sales.ts.
 */

// ---------- Courses ----------

interface Course {
  id: string; title: string; summary: string | null; imageRef: string | null; background: string; priceMinor: number; currency: string;
  accessDays: number | null; status: "draft" | "published"; version: number;
}
const courseFields = `c.id,c.title,c.summary,c.image_ref AS "imageRef",c.background,c.price_minor::float8 AS "priceMinor",c.currency,
  c.access_days AS "accessDays",c.status,c.version`;
const counts = `(SELECT count(*)::int FROM forge.course_lessons WHERE course_id=c.id) AS "lessonCount",
  (SELECT coalesce(sum(v.seconds),0)::int FROM forge.course_lessons l JOIN forge.course_videos v ON v.id=l.video_id WHERE l.course_id=c.id) AS seconds,
  (SELECT count(*)::int FROM forge.course_access WHERE course_id=c.id AND (ends_at IS NULL OR ends_at>now())) AS "studentCount",
  (SELECT coalesce(sum(amount_minor),0)::float8 FROM forge.course_orders WHERE course_id=c.id AND status='completed') AS "soldMinor"`;

async function listCourses(context: Context) {
  queryKeys(context, []);
  const items = await context.db.rows(`SELECT ${courseFields},${counts} FROM forge.courses c WHERE c.branch_id=$1 ORDER BY c.sort_order,c.created_at DESC LIMIT ${MAX_COURSES}`, [identify(context).branchId]);
  return { items, uploadsReady: mediaStore() !== null };
}

async function readCourse(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const course = await context.db.one<Course>(`SELECT ${courseFields},${counts} FROM forge.courses c WHERE c.id=$1 AND c.branch_id=$2`, [context.params.id, a.branchId]);
  if (!course) missing("Course not found.");
  const lessons = await context.db.rows(`SELECT ${lessonFields} FROM forge.course_lessons l LEFT JOIN forge.course_videos v ON v.id=l.video_id WHERE l.course_id=$1 ORDER BY l.sort_order,l.created_at`, [course.id]);
  etag(context, course.version);
  return { ...course, lessons };
}

async function ownCourse(context: Context, courseId: string | undefined) {
  const course = await context.db.one<Course>(`SELECT ${courseFields} FROM forge.courses c WHERE c.id=$1 AND c.branch_id=$2 FOR UPDATE`, [courseId, identify(context).branchId]);
  if (!course) missing("Course not found.");
  return course;
}

async function writeCourse(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 16_384);
  const b = await branch(context);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await ownCourse(context, context.params.id) : undefined;
    if (existing) matchVersion(context, existing.version);
    else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.courses WHERE branch_id=$1", [a.branchId]);
      if ((count?.n ?? 0) >= MAX_COURSES) conflict(`Keep at most ${MAX_COURSES} courses. Delete old ones first.`);
    }
    const pick = <K extends keyof Course>(key: K, parse: (value: unknown) => Course[K], fallback: Course[K]): Course[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Title", 120), ""),
      summary: pick("summary", (v) => optional(v, "Description", 4000), null),
      imageRef: pick("imageRef", (v) => ownMedia(context, ref(v, "Picture", isImageRef, "Picture must be an https link or an uploaded picture.")), null),
      background: pick("background", (v) => choice(v, "background", BACKGROUND_KEYS), "brand"),
      priceMinor: pick("priceMinor", (v) => integer(v, "Price", 0, 100_000_000), 0),
      accessDays: pick("accessDays", (v) => (v == null ? null : integer(v, "Days", 1, 3650)), null),
      status: pick("status", (v) => choice(v, "status", ["draft", "published"]), "draft"),
    };
    if (!next.title) invalid("Title is required.");
    if (next.priceMinor > 0 && next.priceMinor < MIN_ONLINE_MINOR) invalid("The price must be at least 1, or 0 for a free course.");
    if (next.status === "published" && existing?.status !== "published") {
      const ready = existing && await context.db.one("SELECT 1 FROM forge.course_lessons WHERE course_id=$1 AND video_id IS NOT NULL LIMIT 1", [existing.id]);
      if (!ready) conflict("Add at least one lesson with a video before you publish.", "course-empty");
    }
    const courseId = existing?.id ?? id("crs");
    const values = [next.title, next.summary, next.imageRef, next.background, next.priceMinor, next.accessDays, next.status];
    if (existing) {
      await context.db.rows(`UPDATE forge.courses SET title=$3,summary=$4,image_ref=$5,background=$6,price_minor=$7,access_days=$8,status=$9,version=version+1 WHERE id=$1 AND branch_id=$2`,
        [courseId, a.branchId, ...values]);
    } else {
      await context.db.rows(`INSERT INTO forge.courses (id,branch_id,title,summary,image_ref,background,price_minor,access_days,status,currency,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [courseId, a.branchId, ...values, b.currency, a.userId]);
    }
    await audit(context, `course.${existing ? "updated" : "created"}`, "course", courseId, { title: next.title, status: next.status, priceMinor: next.priceMinor });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    const result = { id: courseId, ...next, currency: existing?.currency ?? b.currency, version };
    return existing ? result : created(context, `/courses/${courseId}`, result);
  });
}

async function deleteCourse(context: Context) {
  const a = identify(context);
  const videos = await context.db.transaction(async () => {
    const course = await ownCourse(context, context.params.id);
    const used = await context.db.one(`SELECT 1 FROM forge.course_access WHERE course_id=$1
      UNION ALL SELECT 1 FROM forge.course_orders WHERE course_id=$1 AND (status IN ('creating','created') OR (status='completed' AND amount_minor>0)) LIMIT 1`, [course.id]);
    if (used) conflict("Students have bought or been given this course. Hide it instead: nobody new sees it, and they keep it.", "course-in-use");
    const lessons = await context.db.rows<{ videoId: string | null }>('SELECT video_id AS "videoId" FROM forge.course_lessons WHERE course_id=$1', [course.id]);
    await context.db.rows("DELETE FROM forge.courses WHERE id=$1", [course.id]);
    const removed = await release(context, lessons.map((l) => l.videoId));
    await audit(context, "course.deleted", "course", course.id, { title: course.title });
    return removed;
  });
  await purgeVideos(context, videos.map((video) => ({ id: video, branchId: a.branchId })));
  return { deleted: true };
}

/** Marks videos no lesson shows any more. Their files go once the change is saved. */
async function release(context: Context, videoIds: (string | null)[]): Promise<string[]> {
  const ids = videoIds.filter((v): v is string => v !== null);
  if (ids.length) await context.db.rows("UPDATE forge.course_videos SET status='removed' WHERE id=ANY($1::text[]) AND branch_id=$2", [ids, identify(context).branchId]);
  return ids;
}

// ---------- Lessons ----------

interface Lesson { id: string; courseId: string; section: string | null; title: string; notes: string | null; preview: boolean; videoId: string | null; version: number }
const lessonFields = `l.id,l.course_id AS "courseId",l.section,l.title,l.notes,l.preview,l.video_id AS "videoId",l.version,v.seconds,v.bytes::float8 AS bytes,v.hd`;

async function writeLesson(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 16_384);
  const { lesson, replaced } = await context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Lesson>(`
      SELECT id,course_id AS "courseId",section,title,notes,preview,video_id AS "videoId",version FROM forge.course_lessons WHERE id=$1 AND branch_id=$2 FOR UPDATE
    `, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Lesson not found.");
    if (existing) matchVersion(context, existing.version);
    const courseId = existing?.courseId ?? (await ownCourse(context, context.params.id)).id;
    const pick = <K extends keyof Lesson>(key: K, parse: (value: unknown) => Lesson[K], fallback: Lesson[K]): Lesson[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    const next = {
      title: pick("title", (v) => string(v, "Lesson name", 120), ""),
      section: pick("section", (v) => optional(v, "Chapter", 80), null),
      notes: pick("notes", (v) => optional(v, "Notes", 2000), null),
      preview: pick("preview", (v) => bool(v, "preview"), false),
      videoId: pick("videoId", (v) => optional(v, "Video", 64), null),
    };
    if (!next.title) invalid("Give the lesson a name.");
    if (next.videoId && next.videoId !== existing?.videoId) {
      const video = await context.db.one("SELECT 1 FROM forge.course_videos v WHERE id=$1 AND branch_id=$2 AND status='ready' AND NOT EXISTS (SELECT 1 FROM forge.course_lessons l WHERE l.video_id=v.id) FOR UPDATE", [next.videoId, a.branchId]);
      if (!video) conflict("The video is not ready. Upload it again.", "video-not-ready");
    }
    const lessonId = existing?.id ?? id("les");
    if (existing) {
      await context.db.rows("UPDATE forge.course_lessons SET title=$2,section=$3,notes=$4,preview=$5,video_id=$6,version=version+1 WHERE id=$1",
        [lessonId, next.title, next.section, next.notes, next.preview, next.videoId]);
    } else {
      const count = await context.db.one<{ n: number }>("SELECT count(*)::int AS n FROM forge.course_lessons WHERE course_id=$1", [courseId]);
      if ((count?.n ?? 0) >= MAX_LESSONS) conflict(`A course holds at most ${MAX_LESSONS} lessons.`);
      await context.db.rows(`INSERT INTO forge.course_lessons (id,course_id,branch_id,title,section,notes,preview,video_id,sort_order)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,(SELECT coalesce(max(sort_order),-1)+1 FROM forge.course_lessons WHERE course_id=$2))`,
        [lessonId, courseId, a.branchId, next.title, next.section, next.notes, next.preview, next.videoId]);
    }
    const removed = existing?.videoId && existing.videoId !== next.videoId ? await release(context, [existing.videoId]) : [];
    await audit(context, `course_lesson.${existing ? "updated" : "created"}`, "course_lesson", lessonId, { courseId, title: next.title });
    const version = (existing?.version ?? 0) + 1;
    etag(context, version);
    return { lesson: { id: lessonId, courseId, ...next, version }, replaced: removed };
  });
  await purgeVideos(context, replaced.map((video) => ({ id: video, branchId: a.branchId })));
  return isUpdate ? lesson : created(context, `/courses/${lesson.courseId}`, lesson);
}

async function deleteLesson(context: Context) {
  const a = identify(context);
  const videos = await context.db.transaction(async () => {
    const row = await context.db.one<{ title: string; videoId: string | null; courseId: string }>(
      'DELETE FROM forge.course_lessons WHERE id=$1 AND branch_id=$2 RETURNING title,video_id AS "videoId",course_id AS "courseId"', [context.params.id, a.branchId]);
    if (!row) missing("Lesson not found.");
    await audit(context, "course_lesson.deleted", "course_lesson", context.params.id!, { title: row.title, courseId: row.courseId });
    return release(context, [row.videoId]);
  });
  await purgeVideos(context, videos.map((video) => ({ id: video, branchId: a.branchId })));
  return { deleted: true };
}

/** Saves the order of a course's lessons, or of the courses themselves. */
const saveOrder = (of: "lessons" | "courses") => async (context: Context) => {
  const a = identify(context);
  const { ids } = await json(context, 16_384);
  const max = of === "lessons" ? MAX_LESSONS : MAX_COURSES;
  if (!Array.isArray(ids) || !ids.length || ids.length > max) invalid("Send the whole list in its new order.");
  const order = ids.map((value) => string(value, "id", 64));
  await context.db.transaction(async () => {
    const [table, scope, value] = of === "lessons" ? ["course_lessons", "course_id", (await ownCourse(context, context.params.id)).id] : ["courses", "branch_id", a.branchId];
    const moved = await context.db.rows(`UPDATE forge.${table} t SET sort_order=o.nr FROM unnest($2::text[]) WITH ORDINALITY o(id,nr) WHERE t.id=o.id AND t.${scope}=$1 RETURNING t.id`, [value, order]);
    if (moved.length !== new Set(order).size || moved.length !== order.length) conflict("The list changed meanwhile. Reload and try again.");
  });
  return { ids: order };
};

// ---------- Coupons ----------

interface Coupon {
  id: string; code: string; courseId: string | null; percentOff: number | null; amountOffMinor: number | null; startsAt: Date; endsAt: Date | null;
  maxUses: number | null; active: boolean; version: number;
}
const couponFields = `k.id,k.code,k.course_id AS "courseId",k.percent_off AS "percentOff",k.amount_off_minor::float8 AS "amountOffMinor",k.starts_at AS "startsAt",
  k.ends_at AS "endsAt",k.max_uses AS "maxUses",k.active,k.version`;

async function listCoupons(context: Context) {
  queryKeys(context, []);
  return { items: await context.db.rows(`
    SELECT ${couponFields},(SELECT count(*)::int FROM forge.course_orders WHERE coupon_id=k.id AND status='completed') AS uses
    FROM forge.course_coupons k WHERE k.branch_id=$1 ORDER BY k.active DESC,k.created_at DESC LIMIT 200
  `, [identify(context).branchId]) };
}

async function writeCoupon(context: Context, isUpdate: boolean) {
  const a = identify(context);
  const body = await json(context, 4_096);
  return context.db.transaction(async () => {
    const existing = isUpdate ? await context.db.one<Coupon>(`SELECT ${couponFields} FROM forge.course_coupons k WHERE k.id=$1 AND k.branch_id=$2 FOR UPDATE`, [context.params.id, a.branchId]) : undefined;
    if (isUpdate && !existing) missing("Coupon not found.");
    if (existing) matchVersion(context, existing.version);
    const pick = <K extends keyof Coupon>(key: K, parse: (value: unknown) => Coupon[K], fallback: Coupon[K]): Coupon[K] =>
      body[key] === undefined ? existing?.[key] ?? fallback : parse(body[key]);
    const next = {
      code: pick("code", (v) => cleanCode(string(v, "Code", 40)), ""),
      courseId: pick("courseId", (v) => optional(v, "Course", 64), null),
      percentOff: pick("percentOff", (v) => (v == null ? null : integer(v, "Percent off", 1, 100)), null),
      amountOffMinor: pick("amountOffMinor", (v) => (v == null ? null : integer(v, "Amount off", 1, 100_000_000)), null),
      startsAt: pick("startsAt", (v) => new Date(instant(v, "Start")), new Date()),
      endsAt: pick("endsAt", (v) => (v == null ? null : new Date(instant(v, "End"))), null),
      maxUses: pick("maxUses", (v) => (v == null ? null : integer(v, "Number of uses", 1, 1_000_000)), null),
      active: pick("active", (v) => bool(v, "active"), true),
    };
    if (!COUPON_CODE.test(next.code)) invalid("Use 3 to 24 letters, numbers, dashes or underscores for the code.");
    if ((next.percentOff === null) === (next.amountOffMinor === null)) invalid("Choose either a percentage or an amount off.");
    if (next.endsAt && new Date(next.endsAt) <= new Date(next.startsAt)) invalid("The coupon must end after it starts.");
    if (next.courseId && !await context.db.one("SELECT 1 FROM forge.courses WHERE id=$1 AND branch_id=$2", [next.courseId, a.branchId])) missing("Course not found.");
    if (await context.db.one("SELECT 1 FROM forge.course_coupons WHERE branch_id=$1 AND code=$2 AND id<>$3", [a.branchId, next.code, existing?.id ?? ""])) conflict("You already have a coupon with this code.", "coupon-exists");
    const couponId = existing?.id ?? id("cpn");
    const values = [couponId, a.branchId, next.code, next.courseId, next.percentOff, next.amountOffMinor, next.startsAt, next.endsAt, next.maxUses, next.active];
    if (existing) {
      await context.db.rows(`UPDATE forge.course_coupons SET code=$3,course_id=$4,percent_off=$5,amount_off_minor=$6,starts_at=$7,ends_at=$8,max_uses=$9,active=$10,version=version+1 WHERE id=$1 AND branch_id=$2`, values);
    } else {
      await context.db.rows(`INSERT INTO forge.course_coupons (id,branch_id,code,course_id,percent_off,amount_off_minor,starts_at,ends_at,max_uses,active,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [...values, a.userId]);
    }
    await audit(context, `course_coupon.${existing ? "updated" : "created"}`, "course_coupon", couponId, { code: next.code, percentOff: next.percentOff, amountOffMinor: next.amountOffMinor, active: next.active });
    const result = { id: couponId, ...next, version: (existing?.version ?? 0) + 1 };
    etag(context, result.version);
    return existing ? result : created(context, "/courses/coupons", result);
  });
}

async function deleteCoupon(context: Context) {
  return context.db.transaction(async () => {
    const a = identify(context);
    const used = await context.db.one("SELECT 1 FROM forge.course_orders WHERE coupon_id=$1 AND branch_id=$2 AND status IN ('creating','created','completed') LIMIT 1", [context.params.id, a.branchId]);
    if (used) conflict("Students have used this coupon. Turn it off instead.", "coupon-used");
    const row = await context.db.one<{ code: string }>("DELETE FROM forge.course_coupons WHERE id=$1 AND branch_id=$2 RETURNING code", [context.params.id, a.branchId]);
    if (!row) missing("Coupon not found.");
    await audit(context, "course_coupon.deleted", "course_coupon", context.params.id!, { code: row.code });
    return { deleted: true };
  });
}

const students = ["member"] as const;
const { startVideo, uploadLinks, finishVideo, dropVideo, watchAsStaff } = courseVideoHandlers;
export const courseRoutes: Route[] = [
  { method: "GET", path: "/courses", access: management, handler: listCourses },
  { method: "POST", path: "/courses", access: management, handler: (context) => writeCourse(context, false) },
  { method: "PUT", path: "/courses/order", access: management, handler: saveOrder("courses") },
  { method: "GET", path: "/courses/{id}", access: management, handler: readCourse },
  { method: "PATCH", path: "/courses/{id}", access: management, handler: (context) => writeCourse(context, true) },
  { method: "DELETE", path: "/courses/{id}", access: management, handler: deleteCourse },
  { method: "POST", path: "/courses/{id}/lessons", access: management, handler: (context) => writeLesson(context, false) },
  { method: "PUT", path: "/courses/{id}/order", access: management, handler: saveOrder("lessons") },
  { method: "PATCH", path: "/courses/lessons/{id}", access: management, handler: (context) => writeLesson(context, true) },
  { method: "DELETE", path: "/courses/lessons/{id}", access: management, handler: deleteLesson },
  // The same as /app/media, for staff who manage courses but not the rest of the app.
  { method: "POST", path: "/courses/media", access: management, handler: createUpload },
  { method: "POST", path: "/courses/videos", access: management, handler: startVideo },
  { method: "GET", path: "/courses/videos/{id}", access: management, handler: watchAsStaff },
  { method: "DELETE", path: "/courses/videos/{id}", access: management, handler: dropVideo },
  { method: "POST", path: "/courses/videos/{id}/links", access: management, handler: uploadLinks },
  { method: "POST", path: "/courses/videos/{id}/finish", access: management, handler: finishVideo },
  { method: "GET", path: "/courses/coupons", access: management, handler: listCoupons },
  { method: "POST", path: "/courses/coupons", access: management, handler: (context) => writeCoupon(context, false) },
  { method: "PATCH", path: "/courses/coupons/{id}", access: management, handler: (context) => writeCoupon(context, true) },
  { method: "DELETE", path: "/courses/coupons/{id}", access: management, handler: deleteCoupon },
  { method: "GET", path: "/courses/{id}/students", access: management, handler: courseStudents },
  { method: "POST", path: "/courses/{id}/students", access: management, handler: giveCourse },
  { method: "POST", path: "/courses/{id}/students/{memberId}/remove", access: management, handler: takeCourse },
  { method: "GET", path: "/app/lessons/{id}/video", access: students, handler: watchLesson },
  { method: "PUT", path: "/app/lessons/done", access: students, handler: saveProgress },
  { method: "POST", path: "/app/courses/{id}/price", access: students, handler: quoteCourse },
  { method: "POST", path: "/app/courses/{id}/buy", access: students, handler: buyCourse },
  { method: "POST", path: "/app/courses/{id}/check", access: students, handler: checkCourse },
];
