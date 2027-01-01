import "server-only";
import { desk, staff } from "../domain/access";
import { choice, integer, json, queryKeys } from "../api/input";
import { conflict, invalid, missing } from "../api/problem";
import { created, identify, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { deleteObject, mediaStore, presign } from "../platform/r2";
import { audit } from "../services/audit";
import { fileSize, MAX_PICTURE_BYTES } from "../../lib/media/plan";
import { can } from "../../lib/access/permissions";
import { roomFor, STUDENT_FILE_KEY } from "./student-app-media";

/*
 * A student's photo and ID documents, in R2 under students/. The browser shrinks
 * a picture and uploads it straight to R2. It is read only through this route,
 * which checks the caller and hands out a link that lasts five minutes.
 */

const TYPES = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" } as const;
const KINDS = { photo: "photo_ref", document1: "document1_ref", document2: "document2_ref" } as const;

/** A file name a request wants to save on a student: only one uploaded for this branch. */
export function studentFileRef(context: Context, raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string" || !STUDENT_FILE_KEY.test(raw) || raw.split("/")[1] !== identify(context).branchId) invalid("That file was not uploaded here. Choose it again.");
  return raw;
}

/** Removes files that no student points at any more. Failures are left to the storage tidy-up. */
export async function deleteStudentFiles(refs: (string | null | undefined)[]): Promise<void> {
  const store = mediaStore();
  if (!store) return;
  await Promise.all(refs.filter((ref): ref is string => Boolean(ref)).map((ref) => deleteObject(store, ref).catch(() => false)));
}

async function createUpload(context: Context) {
  const a = identify(context);
  const body = await json(context, 1_024);
  const store = mediaStore();
  if (!store) conflict("File storage is not set up yet, so photos and documents can't be saved. Follow docs/STUDENT_APP.md to turn uploads on.", "uploads-not-configured");
  const contentType = choice(body.contentType, "file type", Object.keys(TYPES) as (keyof typeof TYPES)[]);
  const size = integer(body.size, "size", 1);
  if (size > MAX_PICTURE_BYTES) invalid(`The picture is too big. Keep it under ${fileSize(MAX_PICTURE_BYTES)}.`);
  await roomFor(context, store, size);
  const key = `students/${a.branchId}/${id("f").slice(2)}.${TYPES[contentType]}`;
  await audit(context, "student_file.upload_started", "student_file", key, { contentType, size });
  return created(context, "/member-files", {
    ref: key,
    uploadUrl: presign(store, "PUT", key, { expiresSeconds: 900, headers: { "content-type": contentType, "content-length": String(size) } }),
    contentType,
  });
}

async function openFile(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const kind = choice(context.params.kind, "kind", Object.keys(KINDS) as (keyof typeof KINDS)[]);
  // ID documents are for the people who register students.
  if (kind !== "photo" && !can(a, "students.edit")) missing("File not found.");
  const row = await context.db.one<{ ref: string | null }>(`
    SELECT m.${KINDS[kind]} AS ref FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2
      AND (NOT $3::bool OR EXISTS (SELECT 1 FROM forge.trainer_assignments t
        WHERE t.member_id=m.id AND t.branch_id=m.branch_id AND t.trainer_id=$4 AND t.assigned_to IS NULL))
  `, [context.params.id, a.branchId, a.role === "trainer", a.trainerId]);
  const store = mediaStore();
  if (!row?.ref || !store || !STUDENT_FILE_KEY.test(row.ref)) missing("File not found.");
  context.headers.set("Location", presign(store, "GET", row.ref, { expiresSeconds: 300 }));
  return new Response(null, { status: 302, headers: context.headers });
}

export const studentFileRoutes: Route[] = [
  { method: "POST", path: "/member-files", access: desk, handler: createUpload },
  { method: "GET", path: "/members/{id}/files/{kind}", access: staff, handler: openFile },
];
