import "server-only";
import { randomBytes } from "node:crypto";
import { boolean as bool, integer, json, queryKeys, string } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, identify, type Context } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { decryptProviderSecret, encryptProviderSecret } from "../platform/provider-crypto";
import { deleteObjects, listObjects, mediaStore, presign, type MediaStore } from "../platform/r2";
import { audit } from "../services/audit";
import { roomFor, STORAGE_LIMIT_BYTES } from "./student-app-media";
import { fileSize } from "../../lib/media/plan";
import { LINKS_PER_REQUEST, MAX_LESSON_BYTES, MAX_PIECE_BYTES, MAX_PIECES, pieceKey, SEAL_BYTES, type Piece } from "../../lib/courses/shared";

/*
 * Course videos. The admin's device cuts and encrypts the video and sends the
 * pieces straight to R2, so neither R2 nor anyone with a copied file can play them.
 * The server makes the key, keeps it encrypted, and hands it out only to someone
 * who may watch.
 */

const KEY_CONTEXT = (videoId: string) => `course-video:${videoId}`;
/** A long video on a slow line takes hours to prepare and send. */
const UPLOAD_LINK_SECONDS = 3 * 3600;
const WATCH_LINK_SECONDS = 6 * 3600;
/** Videos looked at per clean-up: each one needs a few outside requests. */
const TIDY_AT_ONCE = 5;

function requireStore(): MediaStore {
  const store = mediaStore();
  if (!store) conflict("Course videos need file storage. Follow docs/STUDENT_APP.md to turn uploads on.", "uploads-not-configured");
  return store;
}

const prefix = (branchId: string, videoId: string) => `course/${branchId}/${videoId}/`;

async function startVideo(context: Context) {
  const a = identify(context);
  const body = await json(context, 2_048);
  const store = requireStore();
  const hd = bool(body.hd, "HD");
  const bytes = integer(body.size, "size", 1);
  if (bytes > MAX_LESSON_BYTES) invalid(`This video would be about ${fileSize(bytes)}. Keep one lesson under ${fileSize(MAX_LESSON_BYTES)}: split it${hd ? ", or turn HD off" : ""}.`);
  const usedBytes = await roomFor(context, store, bytes);
  const videoId = id("cv");
  const key = randomBytes(32).toString("base64");
  await insert(context.db, "course_videos", {
    id: videoId, branch_id: a.branchId, hd, bytes, key_ciphertext: encryptProviderSecret(key, KEY_CONTEXT(videoId)), created_by: a.userId, created_at: new Date(),
  });
  await audit(context, "course_video.upload_started", "course_video", videoId, { hd, bytes });
  return created(context, `/courses/videos/${videoId}`, { videoId, key, storage: { usedBytes, limitBytes: STORAGE_LIMIT_BYTES } });
}

/** Links to send the next pieces. */
async function uploadLinks(context: Context) {
  const a = identify(context);
  const from = integer((await json(context, 1_024)).from, "from", 0, MAX_PIECES - 1);
  const store = requireStore();
  const video = await context.db.one("SELECT 1 FROM forge.course_videos WHERE id=$1 AND branch_id=$2 AND status='uploading'", [context.params.id, a.branchId]);
  if (!video) missing("This upload was stopped. Start it again.");
  const count = Math.min(LINKS_PER_REQUEST, MAX_PIECES - from);
  const now = new Date();
  return { from, urls: Array.from({ length: count }, (_, i) => presign(store, "PUT", pieceKey(a.branchId, context.params.id!, from + i), { expiresSeconds: UPLOAD_LINK_SECONDS, now })) };
}

function piecesInput(value: unknown): Piece[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_PIECES) invalid("The video has no usable pieces.");
  let last = -1;
  return value.map((item) => {
    const [start, bytes] = Array.isArray(item) ? item as unknown[] : [];
    const piece: Piece = [integer(start, "piece start"), integer(bytes, "piece size", SEAL_BYTES + 1, MAX_PIECE_BYTES)];
    if (piece[0] <= last) invalid("The pieces are out of order.");
    last = piece[0];
    return piece;
  });
}

/** Checks that every piece arrived whole before the video can be used in a lesson. */
async function finishVideo(context: Context) {
  const a = identify(context);
  const videoId = context.params.id!;
  const body = await json(context, 262_144);
  const store = requireStore();
  // Sent as text: a long lesson has more pieces than the reader's limit on JSON parts allows.
  const pieces = piecesInput(parsePieces(string(body.pieces, "pieces", 120_000)));
  const mime = string(body.mime, "mime", 120);
  if (!/^video\/mp4; ?codecs="[A-Za-z0-9., ]+"$/.test(mime)) invalid("This kind of video cannot be used.");
  const init = string(body.init, "init", 40_000);
  if (!/^[A-Za-z0-9+/]+=*$/.test(init)) invalid("Invalid video header.");
  const seconds = integer(body.seconds, "seconds", 1, 86_400);
  const row = await context.db.one<{ status: string }>("SELECT status FROM forge.course_videos WHERE id=$1 AND branch_id=$2", [videoId, a.branchId]);
  if (row?.status !== "uploading") missing("This upload was stopped. Start it again.");
  const stored = new Map((await listObjects(store, prefix(a.branchId, videoId))).map((file) => [file.key, file.bytes]));
  if (pieces.some(([, bytes], i) => stored.get(pieceKey(a.branchId, videoId, i)) !== bytes)) {
    conflict("Some of the video did not arrive. Upload it again.", "upload-incomplete");
  }
  const bytes = pieces.reduce((sum, [, size]) => sum + size, 0);
  if (bytes > MAX_LESSON_BYTES * 1.1) invalid(`Keep one lesson under ${fileSize(MAX_LESSON_BYTES)}.`);
  await context.db.rows("UPDATE forge.course_videos SET status='ready',mime=$3,init=$4,pieces=$5::jsonb,seconds=$6,bytes=$7 WHERE id=$1 AND branch_id=$2 AND status='uploading'",
    [videoId, a.branchId, mime, init, JSON.stringify(pieces), seconds, bytes]);
  await audit(context, "course_video.uploaded", "course_video", videoId, { bytes, seconds, pieces: pieces.length });
  return { videoId, seconds, bytes };
}

function parsePieces(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    invalid("The video has no usable pieces.");
  }
}

/** A stopped upload, or a video replaced before the lesson was saved. */
async function dropVideo(context: Context) {
  const a = identify(context);
  const row = await context.db.one(`
    UPDATE forge.course_videos v SET status='removed' WHERE id=$1 AND branch_id=$2 AND NOT EXISTS (SELECT 1 FROM forge.course_lessons l WHERE l.video_id=v.id) RETURNING id
  `, [context.params.id, a.branchId]);
  if (!row) missing("Video not found.");
  await purgeVideos(context, [{ id: context.params.id!, branchId: a.branchId }]);
  return { deleted: true };
}

/** Deletes the files of removed videos. What fails stays marked and is tried again at the next upload. */
export async function purgeVideos(context: Context, videos: { id: string; branchId: string }[], store = mediaStore()): Promise<void> {
  if (!store) return;
  for (const video of videos.slice(0, TIDY_AT_ONCE)) {
    try {
      const files = await listObjects(store, prefix(video.branchId, video.id));
      if (files.length && !await deleteObjects(store, files.map((file) => file.key))) continue;
      await context.db.rows("DELETE FROM forge.course_videos WHERE id=$1 AND status='removed'", [video.id]);
    } catch (error) {
      console.error("Deleting a course video failed", { message: error instanceof Error ? error.message : "unknown" });
    }
  }
}

/** Removes abandoned uploads and videos no lesson uses, and says how much room the rest take. */
export async function tidyCourseVideos(context: Context, store: MediaStore): Promise<number> {
  const old = await context.db.rows<{ id: string; branchId: string }>(`
    UPDATE forge.course_videos SET status='removed' WHERE id IN (
      SELECT v.id FROM forge.course_videos v WHERE v.status='removed' OR (v.created_at<now()-interval '48 hours'
        AND NOT EXISTS (SELECT 1 FROM forge.course_lessons l WHERE l.video_id=v.id)) ORDER BY v.created_at LIMIT ${TIDY_AT_ONCE})
    RETURNING id,branch_id AS "branchId"
  `);
  if (old.length) await purgeVideos(context, old, store);
  return Number((await context.db.one<{ bytes: string }>("SELECT coalesce(sum(bytes),0) AS bytes FROM forge.course_videos"))?.bytes ?? 0);
}

// ---------- Watching ----------

export interface PlayableVideo { id: string; branchId: string; keyCiphertext: string; mime: string; init: string; seconds: number; pieces: Piece[] }
export const playableFields = `v.id,v.branch_id AS "branchId",v.key_ciphertext AS "keyCiphertext",v.mime,v.init,v.seconds,v.pieces`;

/** The first links with everything the player needs; later asks (`?from=`) return only the next links. */
export function videoTicket(context: Context, video: PlayableVideo) {
  const store = requireStore();
  const raw = context.query.get("from") ?? "0";
  const from = /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  const now = new Date();
  const urls = video.pieces.slice(from, from + LINKS_PER_REQUEST)
    .map((_, i) => presign(store, "GET", pieceKey(video.branchId, video.id, from + i), { expiresSeconds: WATCH_LINK_SECONDS, now }));
  if (from > 0) return { from, urls };
  return {
    videoId: video.id, key: decryptProviderSecret(video.keyCiphertext, KEY_CONTEXT(video.id)), mime: video.mime, init: video.init,
    seconds: video.seconds, pieces: video.pieces, from, urls,
  };
}

/** Lets the admin watch what was uploaded. */
async function watchAsStaff(context: Context) {
  queryKeys(context, ["from"]);
  const video = await context.db.one<PlayableVideo>(`SELECT ${playableFields} FROM forge.course_videos v WHERE v.id=$1 AND v.branch_id=$2 AND v.status='ready'`,
    [context.params.id, identify(context).branchId]);
  if (!video) missing("Video not found.");
  return videoTicket(context, video);
}

export const courseVideoHandlers = { startVideo, uploadLinks, finishVideo, dropVideo, watchAsStaff };
