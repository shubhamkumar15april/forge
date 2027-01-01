import "server-only";
import { management } from "../domain/access";
import { choice, integer, json, queryKeys } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { deleteObject, listObjects, mediaStore, presign, type MediaStore } from "../platform/r2";
import { audit } from "../services/audit";
import { tidyCourseVideos } from "./course-videos";
import { isUploadedVideo, MEDIA_KEY } from "../../lib/student-app/config";
import { fileSize, MAX_PICTURE_BYTES, MAX_VIDEO_BYTES } from "../../lib/media/plan";

/*
 * Pictures, videos and animations in R2. Devices shrink them before uploading
 * and the files go straight to R2; only their names are stored in the database.
 */

const MEDIA_TYPES = {
  "image/webp": { ext: "webp", max: MAX_PICTURE_BYTES },
  "image/jpeg": { ext: "jpg", max: MAX_PICTURE_BYTES },
  "image/png": { ext: "png", max: MAX_PICTURE_BYTES },
  "video/mp4": { ext: "mp4", max: MAX_VIDEO_BYTES },
  "video/webm": { ext: "webm", max: MAX_VIDEO_BYTES },
  "application/zip": { ext: "lottie", max: 500_000 },
  "application/json": { ext: "json", max: 500_000 },
} as const;

/** R2 is free up to 10 GB. Uploads stop a little before that. */
export const STORAGE_LIMIT_BYTES = 9_000_000_000;
/** A file uploaded into a form that has not been saved yet must survive. */
const UNUSED_AFTER_MS = 48 * 3_600_000;
/** A Worker on the free plan may make 50 outside requests at once. */
const MAX_DELETES = 20;

/**
 * Every uploaded file some record still shows, in all branches: they share the
 * bucket. A new table or column that holds file names MUST be added here, or its
 * files are deleted as unused.
 */
const USED_FILES_SQL = `
  SELECT image_ref AS ref FROM forge.app_banners WHERE image_ref LIKE 'media/%'
  UNION SELECT animation_ref FROM forge.app_banners WHERE animation_ref LIKE 'media/%'
  UNION SELECT image_ref FROM forge.app_events WHERE image_ref LIKE 'media/%'
  UNION SELECT animation_ref FROM forge.app_events WHERE animation_ref LIKE 'media/%'
  UNION SELECT image_ref FROM forge.app_items WHERE image_ref LIKE 'media/%'
  UNION SELECT link FROM forge.app_items WHERE link LIKE 'media/%'
  UNION SELECT image_ref FROM forge.courses WHERE image_ref LIKE 'media/%'
  UNION SELECT motion->>'opening' FROM forge.app_settings WHERE motion->>'opening' LIKE 'media/%'
  UNION SELECT motion->>'celebrate' FROM forge.app_settings WHERE motion->>'celebrate' LIKE 'media/%'`;
/** The same for students' photos and ID documents. */
export const STUDENT_FILE_KEY = /^students\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(webp|jpg|png)$/;
const STUDENT_FILES_SQL = `
  SELECT photo_ref AS ref FROM forge.members WHERE photo_ref IS NOT NULL
  UNION SELECT document1_ref FROM forge.members WHERE document1_ref IS NOT NULL
  UNION SELECT document2_ref FROM forge.members WHERE document2_ref IS NOT NULL`;

/** Removes files nothing shows any more and says how much room the rest take. */
async function tidyStorage(context: Context, store: MediaStore, prefix = "media/", usedSql = USED_FILES_SQL, pattern = MEDIA_KEY): Promise<number> {
  const stored = await listObjects(store, prefix);
  const used = new Set((await context.db.rows<{ ref: string }>(usedSql)).map((row) => row.ref));
  const unused = stored.filter((file) => pattern.test(file.key) && !used.has(file.key) && Date.now() - file.modified > UNUSED_AFTER_MS).slice(0, MAX_DELETES);
  const removed = await Promise.all(unused.map((file) => deleteObject(store, file.key).catch(() => false)));
  return stored.reduce((sum, file) => sum + file.bytes, 0) - unused.reduce((sum, file, i) => sum + (removed[i] ? file.bytes : 0), 0);
}

/**
 * Refuses a new file when the bucket is too full for it. Chat files have their own folder and are not tidied away.
 * Course videos are thousands of small pieces, so their size comes from the database instead of a long listing.
 */
export async function roomFor(context: Context, store: MediaStore, size: number): Promise<number> {
  const usedBytes = await Promise.all([tidyStorage(context, store), listObjects(store, "chat/"), tidyCourseVideos(context, store),
    tidyStorage(context, store, "students/", STUDENT_FILES_SQL, STUDENT_FILE_KEY)])
    .then(([media, chat, courses, students]) => chat.reduce((sum, file) => sum + file.bytes, media + courses + students))
    .catch((error: unknown) => {
      console.error("Checking file storage failed", { message: error instanceof Error ? error.message : "unknown" });
      conflict("File storage could not be checked. Try again in a minute.", "storage-unavailable");
    });
  if (usedBytes + size > STORAGE_LIMIT_BYTES) {
    conflict(`File storage is full: ${fileSize(usedBytes)} of ${fileSize(STORAGE_LIMIT_BYTES)} is used. Delete old videos, or share links instead. Deleted files free their room after two days.`, "storage-full");
  }
  return usedBytes + size;
}

export async function createUpload(context: Context) {
  const a = identify(context);
  const body = await json(context, 2_048);
  const store = mediaStore();
  if (!store) conflict("File storage is not set up yet. Paste a link instead, or follow docs/STUDENT_APP.md to turn uploads on.", "uploads-not-configured");
  const contentType = choice(body.contentType, "file type", Object.keys(MEDIA_TYPES) as (keyof typeof MEDIA_TYPES)[]);
  const { ext, max } = MEDIA_TYPES[contentType];
  const size = integer(body.size, "size", 1);
  if (size > max) invalid(`The file is too big. Keep it under ${fileSize(max)}.`);
  const usedBytes = await roomFor(context, store, size);
  const key = `media/${a.branchId}/${id("f").slice(2)}.${ext}`;
  await audit(context, "app_media.upload_started", "app_media", key, { contentType, size });
  return created(context, `/app/${key}`, {
    ref: key,
    uploadUrl: presign(store, "PUT", key, { expiresSeconds: 900, headers: { "content-type": contentType, "content-length": String(size) } }),
    contentType,
    storage: { usedBytes, limitBytes: STORAGE_LIMIT_BYTES },
  });
}

/**
 * Sends the app to a short-lived R2 link. The app keeps pictures, so this runs
 * once per device and file. With `?link=1` the link itself is returned, for the
 * video player, which cannot sign in by itself in the Android app.
 */
async function openMedia(context: Context) {
  queryKeys(context, ["link"]);
  const a = identify(context);
  const key = `media/${context.params.branchId}/${context.params.file}`;
  const store = mediaStore();
  if (!store || !MEDIA_KEY.test(key) || context.params.branchId !== a.branchId) missing("File not found.");
  // A video keeps asking for more while it plays and when the student skips about.
  const url = presign(store, "GET", key, { expiresSeconds: isUploadedVideo(key) ? 6 * 3600 : 300 });
  if (context.query.get("link") === "1") return { url };
  context.headers.set("Location", url);
  return new Response(null, { status: 302, headers: context.headers });
}

export const studentAppMediaRoutes: Route[] = [
  { method: "POST", path: "/app/media", access: management, handler: createUpload },
  { method: "GET", path: "/app/media/{branchId}/{file}", access: "session", handler: openMedia },
];
