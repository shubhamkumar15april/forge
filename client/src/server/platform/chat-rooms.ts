import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { signature } from "./crypto";

/**
 * The API's side of group chat (worker/chat-room.mjs): signing tickets, and telling a
 * group's Durable Object that something changed. The object only exists on Cloudflare
 * (`npm run cf:preview` or the live site), never under `next dev` or `next start`.
 */
interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: RequestInit): Promise<Response> };
}

function namespace(): Namespace | null {
  const cloudflare = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  return cloudflare ? (getCloudflareContext().env as { CHAT?: Namespace }).CHAT ?? null : null;
}

export const chatAvailable = () => namespace() !== null;

/** How long a ticket may wait before connecting, and how long the socket it opens lasts. */
const CONNECT_MS = 60_000;
const SOCKET_MS = 15 * 60_000;

export interface TicketClaims {
  branch: string;
  group: string;
  user: string;
  member: string | null;
  name: string;
  full: string;
  staff: boolean;
  rules: Record<string, boolean>;
}

export function signTicket(claims: TicketClaims, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...claims, issuedAt: now, connectBy: now + CONNECT_MS, until: now + SOCKET_MS })).toString("base64url");
  return `${payload}.${signature(`forge:chat-ticket:v1.${payload}`)}`;
}

async function tell<T>(branchId: string, groupId: string, action: "refresh" | "remove" | "delete" | "purge", body: object): Promise<T | null> {
  const rooms = namespace();
  if (!rooms) return null;
  const room = rooms.get(rooms.idFromName(`${branchId}:${groupId}`));
  const response = await room.fetch(`https://chat/internal/${action}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Chat ${action} failed with ${response.status}.`);
  return await response.json() as T;
}

/** For changes already saved in the database: a chat server hiccup must not undo or fail them. */
async function quietly<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    console.error("Telling the chat server failed", { message: error instanceof Error ? error.message : "unknown" });
    return null;
  }
}

/** Open chats reconnect, and so pick up new rules. */
export const refreshRooms = (branchId: string, groupIds: string[]) =>
  quietly(() => Promise.all(groupIds.slice(0, 45).map((group) => tell(branchId, group, "refresh", {}))));
/** A student who left the group is cut off at once. */
export const removeFromRoom = (branchId: string, groupId: string, memberId: string) =>
  quietly(() => tell(branchId, groupId, "remove", { member: memberId }));
export const deleteRoomMessage = (branchId: string, groupId: string, seq: number) =>
  tell<{ deleted: number; media: string[] }>(branchId, groupId, "delete", { seq });
/** Removes everything an erased student wrote. Returns the files to delete. */
export const purgeFromRooms = async (branchId: string, groupIds: string[], memberId: string): Promise<string[]> => {
  const results = await quietly(() => Promise.all(groupIds.slice(0, 45).map((group) => tell<{ media: string[] }>(branchId, group, "purge", { member: memberId }))));
  return results?.flatMap((result) => result?.media ?? []) ?? [];
};
