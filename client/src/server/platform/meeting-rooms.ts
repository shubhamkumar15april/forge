import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { signature } from "./crypto";
import type { MeetingFormat, MeetingQuality, VideoOptions } from "../../lib/meetings/types";

/**
 * The API's side of live classes (worker/meeting-room.mjs): signing tickets, and asking a
 * meeting's Durable Object to end or to let someone in. Like group chat, the object only
 * exists on Cloudflare (`npm run cf:preview` or the live site).
 */
interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> };
}

function namespace(): Namespace | null {
  const cloudflare = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  return cloudflare ? (getCloudflareContext().env as { MEETINGS?: Namespace }).MEETINGS ?? null : null;
}

/** "server": this address has no live rooms. "keys": the Cloudflare Realtime keys are missing. */
export function meetingsReady(): "ready" | "server" | "keys" {
  if (!namespace()) return "server";
  return process.env.FORGE_REALTIME_APP_ID?.trim() && process.env.FORGE_REALTIME_APP_SECRET?.trim() ? "ready" : "keys";
}

const CONNECT_MS = 60_000;
/** Longer than any class; a dropped connection asks for a new ticket anyway. */
const SOCKET_MS = 8 * 3_600_000;

export interface MeetingClaims {
  branch: string; meeting: string; user: string; member: string | null;
  /** What students see, and what hosts see. */
  name: string; full: string;
  host: boolean; record: boolean;
  /** Walks in without being let in. */
  direct: boolean;
  /** Came with the share link, without a login. */
  guest?: boolean;
  title: string; format: MeetingFormat; quality: MeetingQuality;
  /** What this meeting may still use of the month's free streaming, in bytes. */
  budget: number;
  /** How the room starts. */
  options: VideoOptions;
}

export function signMeetingTicket(claims: MeetingClaims, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...claims, issuedAt: now, connectBy: now + CONNECT_MS, until: now + SOCKET_MS })).toString("base64url");
  return `${payload}.${signature(`forge:meeting-ticket:v1.${payload}`)}`;
}

async function tell<T>(branchId: string, meetingId: string, action: "status" | "admit" | "end" | "forget", body: object = {}): Promise<T | null> {
  const rooms = namespace();
  if (!rooms) return null;
  const response = await rooms.get(rooms.idFromName(`${branchId}:${meetingId}`)).fetch(`https://live/internal/${action}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Live room ${action} failed with ${response.status}.`);
  return await response.json() as T;
}

export interface RoomReport { bytes: number; people: { user: string; member: string | null; name: string; first: number; last: number; seconds: number }[] }
export const roomStatus = (branchId: string, meetingId: string) => tell<{ people: number; hosts: number; waiting: number; bytes: number }>(branchId, meetingId, "status");
/** Sends everyone home. The room keeps its list until `forgetRoom`, so saving it can be tried again. */
export const endRoom = (branchId: string, meetingId: string, reason: string) => tell<RoomReport>(branchId, meetingId, "end", { reason });
export const forgetRoom = (branchId: string, meetingId: string) => tell(branchId, meetingId, "forget");
export const admitToRoom = (branchId: string, meetingId: string, members: string[]) => tell<{ admitted: number }>(branchId, meetingId, "admit", { members });
