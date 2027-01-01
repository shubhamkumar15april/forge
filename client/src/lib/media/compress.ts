import { MAX_PICTURE_BYTES, MAX_VIDEO_BYTES, PICTURE_STEPS, PICTURE_TARGET_BYTES, tooBig, type MediaKind } from "./plan";
import { cleanJpeg } from "./metadata";
import { draw } from "./draw";

/** A photo or video that is ready to upload. */
export interface PreparedMedia {
  kind: MediaKind;
  blob: Blob;
  originalBytes: number;
  /** A still from a video, for its place in a list. */
  poster: Blob | null;
}
export interface PrepareOptions {
  /** Send the original. Off unless the person turns it on. */
  hd?: boolean;
  signal?: AbortSignal;
  /** 0 to 1. Photos are too quick to report. */
  onProgress?: (done: number) => void;
}

export const mediaKind = (file: File): MediaKind | null =>
  file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|3gp)$/i.test(file.name) ? "video"
    : file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i.test(file.name) ? "picture" : null;

/** Makes a photo or video ready to upload, on this device: small by default, the original with `hd`. */
export async function prepareMedia(file: File, options: PrepareOptions = {}): Promise<PreparedMedia> {
  const kind = mediaKind(file);
  if (!kind) throw new Error("Choose a photo or a video.");
  options.signal?.throwIfAborted();
  const { blob, poster } = kind === "picture"
    ? { blob: await preparePicture(file, options.hd ?? false), poster: null }
    // The video tools are loaded only when someone picks a video.
    : await (await import("./video")).prepareVideo(file, options);
  options.signal?.throwIfAborted();
  const limit = kind === "picture" ? MAX_PICTURE_BYTES : MAX_VIDEO_BYTES;
  if (blob.size > limit) throw new Error(tooBig(blob.size, limit, options.hd ?? false));
  return { kind, blob, poster, originalBytes: file.size };
}

// ---------- Photos ----------

async function preparePicture(file: File, hd: boolean): Promise<Blob> {
  // Phones can only be relied on to open these three; other formats are converted even in HD.
  if (hd && file.type === "image/jpeg") return new Blob(cleanJpeg(new Uint8Array(await file.arrayBuffer())), { type: "image/jpeg" });
  if (hd && (file.type === "image/png" || file.type === "image/webp")) return file;
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(/\.hei[cf]$/i.test(file.name) || /hei[cf]/.test(file.type)
      ? "This browser can't open iPhone HEIC photos. Send it from the iPhone, or save it as JPG first." : "This file could not be read as a picture.");
  });
  try {
    if (hd) return await draw(image, Infinity, 0.95, "image/jpeg");
    let best: Blob | null = null;
    for (const [edge, quality] of PICTURE_STEPS) {
      let blob = await draw(image, edge, quality, "image/webp");
      // Safari can't write WebP and answers with a PNG. JPEG is smaller, but loses see-through parts.
      if (blob.type !== "image/webp" && (file.type !== "image/png" || blob.size > PICTURE_TARGET_BYTES)) blob = await draw(image, edge, quality, "image/jpeg");
      if (!best || blob.size < best.size) best = blob;
      if (best.size <= PICTURE_TARGET_BYTES) break;
    }
    return best!;
  } finally {
    image.close();
  }
}
