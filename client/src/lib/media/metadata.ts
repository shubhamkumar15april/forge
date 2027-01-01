/**
 * Removes the place, phone model and other hidden details from original files,
 * without touching the picture or sound. Shrunk files are drawn afresh and never
 * hold them; this is for HD, where the original is sent. Many students are
 * children, and phones write the exact spot into every photo and video.
 */

const word = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));

/** The EXIF turn-the-phone value, 1 to 8. */
function orientation(segment: Uint8Array): number {
  if (ascii(segment, 4, 6) !== "Exif\0\0") return 1;
  const view = new DataView(segment.buffer, segment.byteOffset + 10, segment.byteLength - 10);
  try {
    const little = view.getUint16(0) === 0x4949;
    const start = view.getUint32(4, little);
    for (let i = 0; i < view.getUint16(start, little); i++) {
      const entry = start + 2 + i * 12;
      if (view.getUint16(entry, little) === 0x0112) return Math.min(8, Math.max(1, view.getUint16(entry + 8, little)));
    }
  } catch {
    // A damaged block says nothing about the orientation.
  }
  return 1;
}

/** An EXIF block that says only which way up the photo is. */
const orientationSegment = (value: number) => new Uint8Array([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0,
]);

/** Keeps the image data, colour profile and orientation of a JPEG; drops everything else, even a hidden motion clip. */
export function cleanJpeg(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>[] {
  if (word(bytes, 0) !== 0xffd8) throw new Error("This file could not be read as a picture.");
  const kept: Uint8Array<ArrayBuffer>[] = [];
  let turned = 1;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw new Error("This file could not be read as a picture.");
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) break;
    const end = at + 2 + word(bytes, at + 2);
    const segment = bytes.subarray(at, end);
    if (marker === 0xe1) turned = Math.max(turned, orientation(segment));
    const profile = marker === 0xe2 && ascii(segment, 4, 11) === "ICC_PROFILE";
    const wanted = marker < 0xe0 || marker === 0xe0 || marker === 0xee || profile;
    at = end;
    if (marker === 0xda) {
      // Picture data runs until the next real marker; FF00 and restart markers belong to it.
      while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && bytes[at + 1] !== 0xff && !(bytes[at + 1]! >= 0xd0 && bytes[at + 1]! <= 0xd7))) at += 1;
      kept.push(bytes.subarray(end - segment.length, at));
    } else if (wanted) kept.push(segment);
  }
  return [new Uint8Array([0xff, 0xd8]), ...(turned > 1 ? [orientationSegment(turned)] : []), ...kept, new Uint8Array([0xff, 0xd9])];
}

const CONTAINERS = new Set(["moov", "trak"]);
const PRIVATE = new Set(["udta", "meta", "uuid"]);

function blank(bytes: Uint8Array<ArrayBuffer>, from: number, to: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  for (let at = from; at + 8 <= to;) {
    const size = view.getUint32(at) || to - at;
    if (size < 8 || at + size > to) return;
    const type = ascii(bytes, at + 4, 4);
    if (PRIVATE.has(type)) {
      // "free" space of the same length, so nothing else in the file moves.
      bytes.set([0x66, 0x72, 0x65, 0x65], at + 4);
      bytes.fill(0, at + 8, at + size);
    } else if (CONTAINERS.has(type)) blank(bytes, at + 8, at + size);
    at += size;
  }
}

/**
 * Blanks the details block of an MP4 or MOV. Only the small index is read into
 * memory, so this is instant for a file of any size. Null when it is another format.
 */
export async function cleanMp4(file: Blob): Promise<Blob | null> {
  const parts: Blob[] = [];
  let first = true;
  for (let at = 0; at < file.size;) {
    const head = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    if (head.length < 8) break;
    const view = new DataView(head.buffer);
    const type = ascii(head, 4, 4);
    if (first && type !== "ftyp" && type !== "wide" && type !== "moov") return null;
    first = false;
    const short = view.getUint32(0);
    const size = short === 1 && head.length === 16 ? Number(view.getBigUint64(8)) : short || file.size - at;
    if (size < 8) return null;
    const part = file.slice(at, at + size);
    if (short !== 1 && size < 100_000_000 && (type === "moov" || PRIVATE.has(type))) {
      const bytes = new Uint8Array(await part.arrayBuffer());
      blank(bytes, 0, bytes.length);
      parts.push(new Blob([bytes]));
    } else parts.push(part);
    at += size;
  }
  return new Blob(parts, { type: "video/mp4" });
}
