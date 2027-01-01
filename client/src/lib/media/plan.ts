/**
 * How photos and videos are made smaller before they leave the phone or computer.
 * Everything runs on the sender's device; no server ever touches the pixels.
 * Shared by the staff portal and the student app.
 */
export type MediaKind = "picture" | "video";

/** Longest side of a photo, then the quality to try next when a detailed photo is still too big. */
export const PICTURE_STEPS = [[1600, 0.8], [1600, 0.68], [1280, 0.62], [1024, 0.55]] as const;
export const PICTURE_TARGET_BYTES = 600_000;

/** What the server accepts. HD files count in full. */
export const MAX_PICTURE_BYTES = 25_000_000;
export const MAX_VIDEO_BYTES = 500_000_000;

/** Data for a full picture at 30 frames a second. Fast footwork turns blocky much below this. */
export const VIDEO_SIZES = {
  /** Chat, and course lessons without HD: 720p. */
  small: { long: 1280, short: 720, bitrate: 1_600_000 },
  /** Course lessons in HD: 1080p. An original would be three to ten times bigger and stall on mobile data. */
  hd: { long: 1920, short: 1080, bitrate: 5_000_000 },
} as const;
const VIDEO_MIN_BITRATE = 300_000;
export const AUDIO_BITRATE = 96_000;
/** Slow-motion clips play at normal speed on a phone screen that shows 60 frames a second at most. */
const MAX_FRAME_RATE = 60;

export interface VideoSource { width: number; height: number; frameRate: number; durationSeconds: number; bytes: number }
export interface VideoPlan { width: number; height: number; frameRate: number | null; videoBitrate: number; estimatedBytes: number }

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** A smaller picture that keeps the shape and the frame rate, and never asks for more data than the original has. */
export function planVideo(source: VideoSource, to: keyof typeof VIDEO_SIZES = "small"): VideoPlan {
  const size = VIDEO_SIZES[to];
  const long = Math.max(source.width, source.height);
  const short = Math.min(source.width, source.height);
  const scale = Math.min(1, size.long / long, size.short / short);
  const width = even(source.width * scale);
  const height = even(source.height * scale);
  const frameRate = Math.min(source.frameRate || 30, MAX_FRAME_RATE);
  // Small pictures need more data per pixel, and twice the frames far less than twice the data.
  const wanted = size.bitrate * ((width * height) / (size.long * size.short)) ** 0.8 * (frameRate / 30) ** 0.5;
  const videoBitrate = Math.round(Math.max(VIDEO_MIN_BITRATE, Math.min(wanted, sourceBitrate(source) * 0.9)));
  return {
    width, height, videoBitrate, frameRate: source.frameRate > MAX_FRAME_RATE + 2 ? MAX_FRAME_RATE : null,
    estimatedBytes: Math.round(((videoBitrate + AUDIO_BITRATE) * source.durationSeconds) / 8),
  };
}

const sourceBitrate = (source: VideoSource) => (source.bytes * 8) / Math.max(source.durationSeconds, 0.1);

/** True when shrinking could save next to nothing, for example a clip WhatsApp already made small. */
export function alreadySmall(source: VideoSource, plan: VideoPlan): boolean {
  return plan.width >= even(source.width) && plan.frameRate === null && source.bytes <= plan.estimatedBytes * 1.25;
}

export function fileSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

export const tooBig = (bytes: number, limit: number, hd: boolean) =>
  `This file is ${fileSize(bytes)}. The most that can be sent is ${fileSize(limit)}. ${hd ? "Turn HD off to shrink it." : "Trim it, or share a link instead."}`;

/** "48 MB, now 4.1 MB (91% smaller)" */
export function savedText(before: number, after: number): string {
  if (after >= before * 0.98) return fileSize(after);
  return `${fileSize(before)}, now ${fileSize(after)} (${Math.round((1 - after / before) * 100)}% smaller)`;
}
