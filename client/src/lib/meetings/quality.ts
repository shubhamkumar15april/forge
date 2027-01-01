import type { Codec, MeetingQuality, VideoOptions } from "./types";

/**
 * Picture sizes and sound settings. A camera is sent in up to three sizes at once (a: full,
 * b: half, c: quarter) and each viewer receives one, so a small tile costs little data. In a
 * direct call there is one viewer, so there is one size.
 */
const HOST: Record<MeetingQuality, { height: number; bitrates: number[] }> = {
  saver: { height: 360, bitrates: [450_000, 120_000] },
  standard: { height: 720, bitrates: [1_500_000, 450_000, 130_000] },
  high: { height: 1080, bitrates: [2_500_000, 600_000, 150_000] },
};
const STUDENT = { height: 540, bitrates: [800_000, 250_000, 80_000] };
/** VP9 needs about 70 % of VP8's bits for the same picture (measured with the encoders' live settings). */
const NEEDS: Record<Codec, number> = { vp8: 1, vp9: 0.7, av1: 0.7 };

export interface CameraPlan {
  host: boolean; quality: MeetingQuality; saver: boolean; codec: Codec;
  /** Goes straight to one other person. */
  direct: boolean;
}
type Who = Pick<CameraPlan, "host" | "quality" | "direct">;
const plan = ({ host, quality, direct }: Who) => (host || direct || quality === "saver" ? HOST[quality] : STUDENT);
/** Pictures a second. */
export const cameraRate = (host: boolean, saver: boolean) => (host ? (saver ? 24 : 30) : saver ? 20 : 24);
export const cameraHeight = (who: Who) => plan(who).height;

export function cameraLayers(track: MediaStreamTrack, who: CameraPlan): RTCRtpEncodingParameters[] {
  const { height, bitrates } = plan(who);
  const { width: w = 1280, height: h = 720 } = track.getSettings();
  // A phone held upright gives a tall picture; its short side counts.
  const shrink = Math.max(1, Math.min(w, h) / height);
  const large = who.host || who.direct;
  return bitrates.slice(0, who.direct ? 1 : undefined).map((bits, i) => {
    const full = i === 2 ? 15 : cameraRate(large, false);
    const rate = i === 2 ? 15 : cameraRate(large, who.saver);
    // Fewer pictures need fewer bits, so each of them looks the same.
    return { ...(who.direct ? {} : { rid: "abc"[i]! }), maxBitrate: Math.round(who.saver ? bits * (rate / full) * NEEDS[who.codec] : bits), scaleResolutionDownBy: shrink * 2 ** i, maxFramerate: rate };
  });
}

export const screenRate = (options: Pick<VideoOptions, "screenFps">, sound: boolean) => options.screenFps || (sound ? 24 : 5);
export function screenLayers(options: Pick<VideoOptions, "screenFps" | "saver">, sound: boolean, codec: Codec): RTCRtpEncodingParameters[] {
  const maxFramerate = screenRate(options, sound);
  const moving = maxFramerate > 15 || sound;
  const bits = moving ? 2_500_000 : 1_500_000;
  // As with cameras: fewer pictures need fewer bits. Still slides use far less than this.
  const share = moving ? Math.min(1, Math.max(maxFramerate, 15) / 30) : 1;
  return [{ maxBitrate: Math.round(options.saver ? bits * share * NEEDS[codec] : bits), maxFramerate }];
}

/** The smallest size that still looks sharp at `height` real pixels. */
export function bestLayer(layers: string[], height: number, host: boolean, quality: MeetingQuality): string {
  if (layers.length < 2) return layers[0] ?? "";
  const full = plan({ host, quality, direct: false }).height;
  let best = 0;
  for (let i = 1; i < layers.length; i += 1) if (height <= (full / 2 ** i) * 1.25) best = i;
  return layers[best]!;
}
/** Real pixels worth asking for per CSS pixel. Small tiles next to each other gain little from more. */
export const sharpness = (saver: boolean, tiles: number, ratio: number) => Math.min(ratio, saver ? (tiles > 4 ? 1 : tiles > 1 ? 1.5 : 2) : 2);

/** The best format this browser can send, out of those everyone can show. */
export function pickCodec(want: Codec[], able: readonly string[]): Codec {
  return want.find((codec) => able.includes(codec)) ?? "vp8";
}
/** Codecs in the order to offer them: the chosen one first, the rest as a way out. */
export function codecOrder<T extends { mimeType: string; sdpFmtpLine?: string }>(all: T[], first: Codec): T[] {
  const chosen = (c: T) => c.mimeType.toLowerCase() === `video/${first}` && !/profile(-id)?=[1-9]/.test(first === "vp9" || first === "av1" ? c.sdpFmtpLine ?? "" : "");
  return [...all.filter(chosen), ...all.filter((c) => !chosen(c))];
}

export interface Sound { music: boolean; dtx: boolean }
/**
 * Sound settings the browser does not offer an API for. Speech pauses cost nothing (`usedtx`),
 * while music gets both channels and a higher bitrate.
 */
export function tuneOpus(sdp: string, { music, dtx }: Sound): string {
  const type = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!type) return sdp;
  const extra = music ? { stereo: "1", "sprop-stereo": "1", maxaveragebitrate: "128000", usedtx: "0" } : { stereo: "0", maxaveragebitrate: "32000", usedtx: dtx ? "1" : "0" };
  const line = new RegExp(`a=fmtp:${type} ([^\\r\\n]*)`, "g");
  if (!line.test(sdp)) return sdp.replace(new RegExp(`(a=rtpmap:${type} [^\\r\\n]*)`, "g"), `$1\r\na=fmtp:${type} ${Object.entries(extra).map((e) => e.join("=")).join(";")}`);
  return sdp.replace(line, (_, held: string) => {
    const values = Object.fromEntries(held.split(";").map((part) => part.trim().split("=") as [string, string]));
    return `a=fmtp:${type} ${Object.entries({ ...values, ...extra }).map((e) => e.join("=")).join(";")}`;
  });
}
/** The same for a direct call, where every part of the description has its own settings. */
export function tuneParts(sdp: string, sound: (part: number) => Sound): string {
  const [head, ...parts] = sdp.split(/(?=^m=)/m);
  return head + parts.map((part, i) => (part.startsWith("m=audio") ? tuneOpus(part, sound(i)) : part)).join("");
}
