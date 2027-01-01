/**
 * What the live room server (worker/meeting-room.mjs) sends and accepts, and the few
 * facts about live classes that the API, the portal and the student app share.
 */
export const MEETING_FORMATS = [
  { key: "class", label: "Class", hint: "Students see and hear the instructor. The instructor sees every student who turns the camera on. Best for teaching, and uses the least data." },
  { key: "meeting", label: "Meeting", hint: "Everyone can see and hear everyone. For one to one sessions, parent meetings and small groups." },
  { key: "broadcast", label: "Broadcast", hint: "Only hosts are seen and heard. For announcements, shows and big groups." },
] as const;
export type MeetingFormat = (typeof MEETING_FORMATS)[number]["key"];

export const MEETING_ACCESS = [
  { key: "invited", label: "Only invited students", hint: "Anyone else who opens the link waits until you admit them." },
  { key: "everyone", label: "Every student of this branch", hint: "All students see it in their app and walk straight in." },
] as const;
export type MeetingAccess = (typeof MEETING_ACCESS)[number]["key"];

/** What one person watching one full-size video uses in an hour, sound included: `gb` as it is, `saverGb` with the data saver on. */
export const MEETING_QUALITY = [
  { key: "saver", label: "Small (360p)", height: 360, gb: 0.25, saverGb: 0.15 },
  { key: "standard", label: "Standard (720p)", height: 720, gb: 0.7, saverGb: 0.43 },
  { key: "high", label: "Full HD (1080p)", height: 1080, gb: 1.15, saverGb: 0.68 },
] as const;
export type MeetingQuality = (typeof MEETING_QUALITY)[number]["key"];

/** How a class uses the free gigabytes. Set for the branch, and changed by a host inside a class. */
export interface VideoOptions {
  saver: boolean; codecs: boolean; dtx: boolean; direct: boolean;
  /** 0 is automatic. */
  screenFps: 0 | 5 | 15 | 30;
  grid: 4 | 9 | 16 | 25;
}
export const VIDEO_DEFAULTS: VideoOptions = { saver: true, codecs: true, dtx: true, direct: true, screenFps: 0, grid: 9 };
export const VIDEO_SWITCHES = [
  { key: "saver", label: "Save data", hint: "Up to 24 pictures a second and only as many bits as the picture needs. Off: 30 pictures a second at the full bitrate, which uses nearly twice the data." },
  { key: "codecs", label: "Newer video formats", hint: "VP9 for cameras and AV1 for screens look the same with less data. If someone's device can't show them, the class goes back to the older format by itself." },
  { key: "dtx", label: "Send no sound while nobody speaks", hint: "Turn it off if quiet music or soft footwork is cut out. Music mode never cuts anything." },
  { key: "direct", label: "Connect one to one calls directly", hint: "With only two people the video skips Cloudflare and uses none of the free data. If their networks don't allow it, it goes through Cloudflare." },
] as const;
export const SCREEN_CHOICES = [
  { key: 0, label: "Automatic", hint: "5 a second for slides, 24 when shared with sound" },
  { key: 5, label: "5 a second", hint: "slides and notes" },
  { key: 15, label: "15 a second", hint: "scrolling and apps" },
  { key: 30, label: "30 a second", hint: "videos, uses the most data" },
] as const;
export const GRID_CHOICES = [4, 9, 16, 25] as const;
export function videoOptions(raw: unknown): VideoOptions {
  const from = (typeof raw === "object" && raw ? raw : {}) as Partial<Record<keyof VideoOptions, unknown>>;
  const on = (key: "saver" | "codecs" | "dtx" | "direct") => (typeof from[key] === "boolean" ? from[key] : VIDEO_DEFAULTS[key]);
  return {
    saver: on("saver"), codecs: on("codecs"), dtx: on("dtx"), direct: on("direct"),
    screenFps: SCREEN_CHOICES.find((c) => c.key === from.screenFps)?.key ?? VIDEO_DEFAULTS.screenFps, grid: GRID_CHOICES.find((n) => n === from.grid) ?? VIDEO_DEFAULTS.grid,
  };
}

export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60, 120, 1440] as const;
/** Cloudflare's free streaming per month, for the whole account. */
export const FREE_BYTES = 1_000_000_000_000;
/** The doors open this long before the start. */
export const EARLY_MINUTES = 15;

export const REACTIONS = ["👏", "❤️", "🔥", "😂", "🎉", "👍"] as const;
export type Kind = "mic" | "cam" | "screen" | "sound";
export type Codec = "vp8" | "vp9" | "av1";
/** What a student may switch on. Sharing a screen brings its sound with it. */
export type Right = "mic" | "cam" | "screen" | "chat";
export type Rights = Record<Right, boolean>;

export interface Person {
  id: string;
  name: string;
  host: boolean;
  /** Waiting to be let in; only hosts are told about these. */
  waiting: boolean;
  /** When the hand went up, or 0. */
  hand: number;
  /** The microphone is open. */
  mic: boolean;
  /** What others can ask for now, with the picture sizes on offer. "peer" goes over a direct call only. */
  tracks: Partial<Record<Kind, { v: string; layers: string[]; codec?: Codec }>>;
  /** What this person may do, when that differs from the room. */
  may: Partial<Rights>;
}
export interface RoomInfo {
  title: string;
  format: MeetingFormat;
  quality: MeetingQuality;
  may: Rights;
  locked: boolean;
  /** Anyone with the link comes straight in, without a host letting them in. */
  open: boolean;
  /** Shown large to everyone. */
  spotlight: string | null;
  options: VideoOptions;
  /** The newer video formats that everyone here can show. */
  decode: Codec[];
  /** The two people who connect to each other; `live` once that works for both. */
  direct: { id: string; ids: string[]; live: boolean } | null;
  /** Who is saving a recording. */
  recording: string | null;
  startedAt: number;
}
export interface RoomMessage { seq: number; from: string; name: string; host: boolean; text: string; at: number }

/** What the API answers when someone opens a meeting. */
export interface MeetingTicket {
  ticket: string;
  meeting: { id: string; title: string; format: MeetingFormat; quality: MeetingQuality; startsAt: string; endsAt: string };
  host: boolean;
  record: boolean;
  /** Hosts only: the secret part of the link to share. */
  joinCode?: string;
}

/** The link a host shares. It opens the student app's page for guests, or the class itself for a signed-in student. */
export const guestLink = (origin: string, meetingId: string, code: string) => `${origin}/app/#/join/${encodeURIComponent(`${meetingId}.${code}`)}`;

/** Whether `viewer` may be shown this. The server uses the same rule (`mayWatch`). */
export function mayWatch(room: RoomInfo, viewer: { host: boolean }, person: { id: string; host: boolean }, kind: Kind): boolean {
  return viewer.host || person.host || room.spotlight === person.id || kind !== "cam" || room.format === "meeting";
}
export function mayUse(room: RoomInfo, person: Pick<Person, "host" | "may">, right: Right): boolean {
  return person.host || (person.may[right] ?? room.may[right]);
}
