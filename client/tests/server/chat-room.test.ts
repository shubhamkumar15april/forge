// @vitest-environment node
/**
 * The group chat server (worker/chat-room.mjs) in the real Workers runtime, opened
 * with tickets the API signs, and driven by the same client the two apps use.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { signTicket, type TicketClaims } from "@/server/platform/chat-rooms";
import { openRoom, type RoomState } from "@/lib/chat/room";

const SECRET = Buffer.alloc(32, 7).toString("base64url");
let server: Miniflare;
let base: URL;

const rules = { text: true, links: false, pictures: false, videos: false, files: false };
const student = (name: string, extra: Partial<TicketClaims> = {}): TicketClaims => ({
  branch: "b_1", group: "bat_1", user: `usr_${name}`, member: `mem_${name}`, name: `${name} K.`, full: `${name} Kumar`, staff: false, rules, ...extra,
});
const teacher = (extra: Partial<TicketClaims> = {}): TicketClaims => ({ ...student("Meera"), member: null, name: "Meera", full: "Meera", staff: true, ...extra });

beforeAll(async () => {
  process.env.FORGE_APP_SECRET = SECRET;
  server = new Miniflare(convertV4MiniflareOptions({
    modules: [
      { type: "ESModule", path: "entry.mjs", contents: `
        import { handleChatSocket } from "./chat-room.mjs";
        export { ChatRoom } from "./chat-room.mjs";
        export default { fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname.startsWith("/internal/")) return env.CHAT.get(env.CHAT.idFromName(url.searchParams.get("room"))).fetch(request);
          return handleChatSocket(request, env);
        } };
      ` },
      { type: "ESModule", path: "chat-room.mjs", contents: readFileSync(resolve("worker/chat-room.mjs"), "utf8") },
    ],
    compatibilityDate: "2026-12-01",
    durableObjects: { CHAT: { className: "ChatRoom", useSQLite: true } },
    bindings: { FORGE_APP_SECRET: SECRET },
  }));
  base = await server.ready;
}, 60_000);
afterAll(async () => { await server.dispose(); });

/** One person's open chat. */
function join(claims: TicketClaims, options: { ticket?: () => string } = {}) {
  let state!: RoomState;
  const room = openRoom({
    url: `ws://${base.host}/chat-socket`,
    ticket: async () => ({ ticket: options.ticket?.() ?? signTicket(claims), group: { id: claims.group, name: "Batch" }, rules: claims.rules as never, moderator: claims.staff }),
    onChange: (next) => { state = next; },
  });
  return { room, state: () => state };
}
const until = (check: () => boolean) => vi.waitFor(() => { expect(check()).toBe(true); }, { timeout: 5_000, interval: 20 });
const internal = async (action: string, body: object, room = "b_1:bat_1") =>
  (await server.dispatchFetch(`http://chat/internal/${action}?room=${encodeURIComponent(room)}`, { method: "POST", body: JSON.stringify(body) })).json();
const texts = (s: RoomState) => s.messages.map((m) => (m.deleted ? "(removed)" : m.text));

describe("group chat server", () => {
  it("delivers messages to the group, shows students short names and applies the sending rules", async () => {
    const asha = join(student("Asha"));
    const meera = join(teacher());
    await until(() => asha.state().status === "live" && meera.state().status === "live");

    asha.room.send("Hello class");
    meera.room.send("Welcome! See https://academy.example/rules");
    await until(() => asha.state().messages.length === 2 && meera.state().messages.length === 2);
    const hello = (s: RoomState) => s.messages.find((m) => m.text === "Hello class")!;
    expect(hello(asha.state())).toMatchObject({ own: true, name: "Asha K." });
    expect(hello(meera.state())).toMatchObject({ own: false, name: "Asha Kumar", staff: false });

    // Students may not send links here; staff may.
    for (const text of ["look www.example.com/x", "go to bit.ly/abc", "HTTP://EXAMPLE.ORG"]) {
      asha.room.dismiss();
      asha.room.send(text);
      await until(() => asha.state().problem === "Links are switched off for students in this group.");
    }
    asha.room.send("", { ref: `chat/b_1/bat_1/${"a".repeat(32)}.webp`, kind: "picture", bytes: 10 });
    await until(() => asha.state().problem === "Photos are switched off for students in this group.");
    // A file from another group can't be shown in this one, even by staff.
    meera.room.send("", { ref: `chat/b_1/bat_2/${"a".repeat(32)}.webp`, kind: "picture", bytes: 10 });
    await until(() => meera.state().problem === "That file can't be sent here.");
    expect(asha.state().messages).toHaveLength(2);
    expect(asha.state().pending).toHaveLength(0);
    asha.room.close();
    meera.room.close();
  });

  it("gives a returning phone only what changed, and refuses forged tickets", async () => {
    const group = { group: "bat_sync" };
    let saved: { rev: number; messages: RoomState["messages"] } | null = null;
    const first = openRoom({
      url: `ws://${base.host}/chat-socket`, onChange: () => undefined, onHistory: (history) => { saved = history; },
      ticket: async () => ({ ticket: signTicket(student("Ravi", group)), group: { id: "bat_sync", name: "Sync" }, rules, moderator: false }),
    });
    first.send("one");
    await until(() => saved?.messages.length === 1);
    first.close();

    const meera = join(teacher(group));
    await until(() => meera.state().status === "live" && meera.state().messages.length === 1);
    meera.room.send("two");
    await until(() => meera.state().messages.length === 2);
    await internal("delete", { seq: meera.state().messages[0]!.seq }, "b_1:bat_sync");
    await until(() => meera.state().messages[0]!.deleted);

    let state!: RoomState;
    const again = openRoom({
      url: `ws://${base.host}/chat-socket`, history: saved, onChange: (next) => { state = next; },
      ticket: async () => ({ ticket: signTicket(student("Ravi", group)), group: { id: "bat_sync", name: "Sync" }, rules, moderator: false }),
    });
    await until(() => state.messages.length === 2 && state.messages[0]!.deleted);
    expect(texts(state)).toEqual(["(removed)", "two"]);
    again.close();
    meera.room.close();

    const forged = `${signTicket(student("Eve", group)).split(".")[0]}.${Buffer.alloc(32).toString("base64url")}`;
    for (const ticket of [forged, signTicket(student("Eve", group), Date.now() - 120_000), "nonsense"]) {
      const eve = join(student("Eve", group), { ticket: () => ticket });
      await until(() => eve.state().status === "offline");
      expect(eve.state().messages).toEqual([]);
      eve.room.close();
    }
  });

  it("cuts off a removed student, erases what they wrote on request and limits fast senders", async () => {
    const group = { group: "bat_remove" };
    const neha = join(student("Neha", group));
    const meera = join(teacher(group));
    await until(() => neha.state().status === "live" && meera.state().status === "live");
    for (let i = 0; i < 21; i += 1) neha.room.send(`message ${i}`);
    await until(() => neha.state().problem?.startsWith("You're sending very fast") === true);
    await until(() => meera.state().messages.length === 20);

    await internal("remove", { member: "mem_Neha" }, "b_1:bat_remove");
    await until(() => neha.state().status === "removed");
    expect(neha.state().problem).toBe("You are no longer in this group.");
    expect(meera.state().status).toBe("live");

    await internal("purge", { member: "mem_Neha" }, "b_1:bat_remove");
    await until(() => meera.state().messages.every((m) => m.deleted));
    const later = join(teacher(group));
    await until(() => later.state().messages.length === 20);
    expect(new Set(later.state().messages.map((m) => m.name))).toEqual(new Set(["Removed student"]));
    neha.room.close();
    meera.room.close();
    later.room.close();
  });

  it("makes open chats reconnect with new rules when the academy changes them", async () => {
    const group = { group: "bat_rules" };
    let allowLinks = false;
    let state!: RoomState;
    const room = openRoom({
      url: `ws://${base.host}/chat-socket`, onChange: (next) => { state = next; },
      ticket: async () => {
        const now = { ...rules, links: allowLinks };
        return { ticket: signTicket(student("Isha", { ...group, rules: now })), group: { id: "bat_rules", name: "Rules" }, rules: now, moderator: false };
      },
    });
    await until(() => state.status === "live");
    allowLinks = true;
    // Tickets signed in the same millisecond as the change count as old.
    await new Promise((done) => setTimeout(done, 5));
    await internal("refresh", {}, "b_1:bat_rules");
    await until(() => state.status === "live" && state.rules?.links === true);
    room.send("www.example.com");
    await until(() => state.messages.length === 1);
    room.close();
  });
});
