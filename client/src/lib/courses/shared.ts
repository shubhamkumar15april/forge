/**
 * What the admin portal, the server and the student app agree on about course
 * videos. A video is cut into pieces of a few seconds. Each piece is encrypted on
 * the admin's device before it is uploaded, and only opened again inside a player.
 */

/** [start in milliseconds, encrypted size in bytes] */
export type Piece = [start: number, bytes: number];

export interface VideoInfo {
  videoId: string;
  /** For example `video/mp4; codecs="avc1.640028, mp4a.40.2"`. */
  mime: string;
  /** The MP4 header, as base64. */
  init: string;
  seconds: number;
  pieces: Piece[];
}
export interface PieceLinks { from: number; urls: string[] }
/** The answer to "let me watch this": the key goes only to someone who may. */
export type VideoTicket = VideoInfo & PieceLinks & { key: string };

/** Links handed out in one request: about 13 minutes of video. */
export const LINKS_PER_REQUEST = 100;
/** A piece ends at the first full picture after this long. */
export const PIECE_SECONDS = 8;
/** The most a piece may be, in case a video has few places to cut. */
export const MAX_PIECE_BYTES = 60_000_000;
export const MAX_PIECES = 2_500;
/** AES-GCM adds a 16-byte seal, which also shows when a piece was changed. */
export const SEAL_BYTES = 16;
/** One lesson. About 50 minutes in HD, or more than two hours without. */
export const MAX_LESSON_BYTES = 2_000_000_000;

export const MAX_LESSONS = 100;
export const MAX_COURSES = 60;
/** Without a connection for this long, saved lessons wait until the app has checked that the course is still the student's. */
export const OFFLINE_DAYS = 30;
/** Razorpay takes nothing below one rupee. */
export const MIN_ONLINE_MINOR = 100;
/** How long a payment page for a course stays open. A coupon with a limit is held meanwhile. */
export const ORDER_MINUTES = 60;

export const pieceKey = (branchId: string, videoId: string, index: number) => `course/${branchId}/${videoId}/${index}`;
export const COUPON_CODE = /^[A-Z0-9_-]{3,24}$/;
export const cleanCode = (value: string) => value.trim().toUpperCase().replace(/\s+/g, "");

export interface CouponTerms { percentOff: number | null; amountOffMinor: number | null }

/** What is left to pay. An amount too small to pay online counts as free. */
export function priceWith(listMinor: number, coupon: CouponTerms | null): number {
  const off = coupon?.percentOff ? Math.round((listMinor * coupon.percentOff) / 100) : coupon?.amountOffMinor ?? 0;
  const left = Math.max(0, listMinor - off);
  return left < MIN_ONLINE_MINOR ? 0 : left;
}

/** "1 h 5 min", "12 min", "40 s" */
export function lengthText(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

export const toBase64 = (bytes: Uint8Array): string => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 32_768) text += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(text);
};
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
