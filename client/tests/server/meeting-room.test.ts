// @vitest-environment node
/**
 * The live class server (worker/meeting-room.mjs) in the real Workers runtime, opened with
 * tickets the API signs. Cloudflare Realtime is played by a function that notes what it is asked.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare, Response as MiniResponse } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { signMeetingTicket, type MeetingClaims } from "@/server/platform/meeting-rooms";
import { VIDEO_DEFAULTS, type RoomInfo } from "@/lib/meetings/types";

const SECRET = Buffer.alloc(32, 9).toString("base64url");
let server: Miniflare;
let base: URL;
let count = 0;
const asked: { path: string; method: string; auth: string | null; body: { tracks?: { location?: string; mid?: string; trackName?: string; sessionId?: string; simulcast?: { preferredRid: string } }[] } }[] = [];

beforeAll(async () => {
  process.env.FORGE_APP_SECRET = SECRET;
  const file = (name: string) => ({ type: "ESModule" as const, path: name, contents: readFileSync(resolve(`worker/${name}`), "utf8") });
  server = new Miniflare(convertV4MiniflareOptions({
    modules: [
      { type: "ESModule", path: "entry.mjs", contents: `
        import { handleMeetingSocket } from "./meeting-room.mjs";
        export { MeetingRoom } from "./meeting-room.mjs";
        export default { fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname.startsWith("/internal/")) return env.MEETINGS.get(env.MEETINGS.idFromName(url.searchParams.get("room"))).fetch(request);
          return handleMeetingSocket(request, env);
        } };
      ` },
      file("meeting-room.mjs"), file("chat-room.mjs"),
    ],
    compatibilityDate: "2026-12-01",
    durableObjects: { MEETINGS: { className: "MeetingRoom", useSQLite: true } },
    bindings: { FORGE_APP_SECRET: SECRET, FORGE_REALTIME_APP_ID: "app1", FORGE_REALTIME_APP_SECRET: "realtime-secret" },
    async outboundService(request: { url: string; method: string; headers: { get(name: string): string | null }; text(): Promise<string> }) {
      const path = new URL(request.url).pathname.replace("/v1/apps/app1/", "");
      const body = JSON.parse(await request.text() || "{}") as (typeof asked)[number]["body"];
      asked.push({ path, method: request.method, auth: request.headers.get("authorization"), body });
      if (path === "sessions/new") return MiniResponse.json({ sessionId: `s${++count}` }, { status: 201 });
      if (path.endsWith("tracks/new") && body.tracks?.[0]?.location === "remote") {
        return MiniResponse.json({ requiresImmediateRenegotiation: true, sessionDescription: { type: "offer", sdp: "their-offer" }, tracks: body.tracks.map((t, i) => ({ sessionId: t.sessionId, trackName: t.trackName, mid: String(i) })) });
      }
      return MiniResponse.json({ sessionDescription: { type: "answer", sdp: "their-answer" }, tracks: body.tracks ?? [] });
    },
  } as unknown as Parameters<typeof convertV4MiniflareOptions>[0]));
  base = await server.ready;
}, 60_000);
afterAll(async () => { await server.dispose(); });

type Message = Record<string, unknown> & { type: string };
type Someone = { id: string; name: string; waiting: boolean; hand: number; mic: boolean; tracks: Record<string, { v: string; layers: string[] }> };
const claims = (meeting: string, name: string, extra: Partial<MeetingClaims> = {}): MeetingClaims => ({
  branch: "b_1", meeting, user: `usr_${name}`, member: `mem_${name}`, name: `${name} K.`, full: `${name} Kumar`, host: false, record: false, direct: true, title: "Salsa", format: "class", quality: "standard", budget: 1e9, options: VIDEO_DEFAULTS, ...extra,
});
const hostClaims = (meeting: string, extra: Partial<MeetingClaims> = {}) => claims(meeting, "Asha", { member: null, name: "Asha", full: "Asha", host: true, record: true, ...extra });

/** One app's connection. It keeps everything it was told. */
function join(who: MeetingClaims, options: { ticket?: string; device?: string; resume?: boolean; can?: object } = {}) {
  const socket = new WebSocket(`ws://${base.host}/live-socket`, ["forge.live", options.ticket ?? signMeetingTicket(who)]);
  const heard: Message[] = [];
  let closed: { code: number; reason: string } | null = null;
  let n = 0;
  const send = (message: object) => socket.send(JSON.stringify(message));
  socket.onmessage = (event) => { heard.push(JSON.parse(String(event.data)) as Message); };
  socket.onclose = ({ code, reason }) => { closed = { code, reason }; };
  socket.onopen = () => send({ type: "hello", device: options.device ?? `device-${who.user}`, resume: options.resume ?? false, can: options.can });
  const until = <T,>(check: () => T) => vi.waitFor(() => { const value = check(); expect(value).toBeTruthy(); return value as NonNullable<T>; }, { timeout: 5_000, interval: 15 });
  return {
    heard, send, close: () => socket.close(),
    told: (type: string, test: (message: Message) => boolean = () => true) => until(() => heard.findLast((m) => m.type === type && test(m))),
    out: () => until(() => closed),
    async rtc(op: string, more: object = {}) {
      const mine = ++n;
      send({ type: "rtc", n: mine, op, ...more });
      return until(() => heard.find((m) => m.type === "rtc" && m.n === mine));
    },
  };
}
const internal = async (meeting: string, action: string, body: object = {}) =>
  (await server.dispatchFetch(`http://live/internal/${action}?room=b_1:${meeting}`, { method: "POST", body: JSON.stringify(body) })).json() as Promise<Record<string, never>>;
const people = (message: Message) => message.people as Someone[];
const settle = () => new Promise((done) => setTimeout(done, 80));

describe("live class server", () => {
  it("lets invited students in with the host and asks the host about anyone else", async () => {
    const meera = join(claims("m1", "Meera"));
    expect(await meera.told("wait")).toMatchObject({ why: "host" });
    const ravi = join(claims("m1", "Ravi", { direct: false }));
    expect(await ravi.told("wait")).toMatchObject({ why: "admit" });

    const asha = join(hostClaims("m1"));
    const first = await asha.told("welcome");
    expect(people(first).filter((p) => p.waiting).map((p) => p.name)).toEqual(["Ravi Kumar"]);
    // The expected student goes in by herself, and sees neither full names nor who is waiting.
    expect(people(await meera.told("welcome")).map((p) => p.name).sort()).toEqual(["Asha", "Meera K."]);
    await settle();
    expect(JSON.stringify(meera.heard)).not.toContain("Ravi");
    expect(ravi.heard.map((m) => m.type)).toEqual(["wait"]);

    asha.send({ type: "host", do: "admit", id: people(first).find((p) => p.waiting)!.id });
    await ravi.told("welcome");
    expect(await meera.told("person", (m) => (m.person as Someone).name === "Ravi K.")).toBeTruthy();
    expect(await internal("m1", "status")).toMatchObject({ people: 3, hosts: 1, waiting: 0 });

    const report = await internal("m1", "end", { reason: "The host ended the class." }) as unknown as { people: { name: string; member: string | null }[] };
    expect(report.people.map((p) => p.name).sort()).toEqual(["Asha", "Meera Kumar", "Ravi Kumar"]);
    for (const one of [asha, meera, ravi]) expect(await one.out()).toEqual({ code: 4000, reason: "The host ended the class." });
    // Nobody comes back into a class that is over.
    expect(await join(claims("m1", "Meera")).out()).toMatchObject({ code: 4000 });
  });

  it("keeps out who was refused or removed until a host admits them, and everyone once locked", async () => {
    const asha = join(hostClaims("m2"));
    await asha.told("welcome");
    const meera = join(claims("m2", "Meera"));
    const { you } = await meera.told("welcome");
    asha.send({ type: "host", do: "remove", id: you });
    expect(await meera.out()).toMatchObject({ code: 4003, reason: "The host removed you from this class." });
    const again = join(claims("m2", "Meera"));
    expect(await again.told("wait")).toMatchObject({ why: "admit" });
    // An invitation from the portal opens the door too.
    expect(await internal("m2", "admit", { members: ["mem_Meera"] })).toEqual({ admitted: 1 });
    await again.told("welcome");
    asha.send({ type: "host", do: "lock", on: true });
    await again.told("room", (m) => (m.room as { locked: boolean }).locked);
    expect(await join(claims("m2", "Ravi")).out()).toMatchObject({ code: 4003, reason: "The host has locked this class." });
    // A student can't use the host's buttons.
    again.send({ type: "host", do: "lock", on: false });
    await settle();
    expect(asha.heard.filter((m) => m.type === "room").at(-1)).toMatchObject({ room: { locked: true } });
  });

  it("publishes only what is allowed and shows a student's camera to hosts alone", async () => {
    const asha = join(hostClaims("m3"));
    await asha.told("welcome");
    const [meera, ravi] = [join(claims("m3", "Meera")), join(claims("m3", "Ravi"))];
    const { you } = await meera.told("welcome");
    await ravi.told("welcome");
    expect(await meera.rtc("publish", { sdp: "o", tracks: [{ kind: "mic", mid: "0" }] })).toMatchObject({ error: "The host has not allowed this." });
    asked.length = 0;
    expect(await meera.rtc("publish", { sdp: "o", tracks: [{ kind: "cam", mid: "0", layers: ["a", "b", "c"] }] })).toMatchObject({ sdp: "their-answer" });
    expect(asked.map((a) => a.path)).toEqual(["sessions/new", expect.stringMatching(/^sessions\/s\d+\/tracks\/new$/)]);
    expect(asked[0]!.auth).toBe("Bearer realtime-secret");
    // Not offered to anyone before data flows.
    await settle();
    expect(asha.heard.some((m) => m.type === "person" && (m.person as Someone).tracks.cam)).toBe(false);
    await meera.rtc("live", { kinds: ["cam"] });
    const seen = await asha.told("person", (m) => Boolean((m.person as Someone).tracks.cam));
    const { v } = (seen.person as Someone).tracks.cam!;
    const want = { tracks: [{ id: you, kind: "cam", v, rid: "b" }] };
    const got = await asha.rtc("pull", want);
    expect(got).toMatchObject({ sdp: "their-offer", tracks: [{ id: you, kind: "cam", mid: "0" }] });
    expect(asked.at(-1)!.body.tracks![0]!.simulcast!.preferredRid).toBe("b");
    // Another student gets nothing, until the host puts her in the spotlight.
    expect(await ravi.rtc("pull", want)).toMatchObject({ tracks: [] });
    asha.send({ type: "host", do: "spotlight", id: you });
    await ravi.told("room", (m) => (m.room as { spotlight: string }).spotlight === you);
    expect(await ravi.rtc("pull", want)).toMatchObject({ tracks: [{ id: you, mid: "0" }] });
    // No app is ever told a session or the secret.
    expect(JSON.stringify([asha.heard, meera.heard, ravi.heard])).not.toMatch(/realtime-secret|"s\d+"/);
    // Taking the right back also stops the camera.
    asha.send({ type: "host", do: "allow", right: "cam", on: false, id: you });
    expect(await meera.told("stop")).toMatchObject({ kinds: ["cam"] });
  });

  it("gives a student the microphone, and mutes everyone again", async () => {
    const asha = join(hostClaims("m4"));
    await asha.told("welcome");
    const meera = join(claims("m4", "Meera"));
    const { you } = await meera.told("welcome");
    meera.send({ type: "hand", up: true });
    await asha.told("person", (m) => (m.person as Someone).hand > 0);
    asha.send({ type: "host", do: "allow", right: "mic", on: true, id: you });
    await meera.told("person", (m) => (m.person as Someone).hand === 0);
    await meera.rtc("publish", { sdp: "o", tracks: [{ kind: "mic", mid: "0" }] });
    await meera.rtc("live", { kinds: ["mic"] });
    meera.send({ type: "mic", on: true });
    await asha.told("person", (m) => (m.person as Someone).mic);
    asha.send({ type: "host", do: "mute", id: "all" });
    expect(await meera.told("stop")).toMatchObject({ kinds: ["mic"], by: "Asha" });
    meera.send({ type: "chat", text: "  Thank you! " });
    expect(await asha.told("chat")).toMatchObject({ line: { text: "Thank you!", name: "Meera Kumar" } });
    // Only one person records, and everyone is told.
    asha.send({ type: "host", do: "record", on: true });
    expect(await meera.told("room", (m) => Boolean((m.room as { recording: unknown }).recording))).toBeTruthy();
  });

  it("keeps a place after a lost connection, moves to the newest screen and stops at the free limit", async () => {
    const asha = join(hostClaims("m5", { budget: 5_000_000 }));
    await asha.told("welcome");
    const meera = join(claims("m5", "Meera", { budget: 5_000_000 }));
    const { you } = await meera.told("welcome");
    await meera.rtc("publish", { sdp: "o", tracks: [{ kind: "cam", mid: "0" }] });
    meera.close();
    const back = join(claims("m5", "Meera", { budget: 5_000_000 }), { resume: true });
    expect(await back.told("welcome")).toMatchObject({ you, resumed: true });
    expect(asha.heard.some((m) => m.type === "left")).toBe(false);
    const phone = join(claims("m5", "Meera", { budget: 5_000_000 }), { device: "another-phone" });
    expect(await phone.told("welcome")).toMatchObject({ you, resumed: false });
    expect(await back.out()).toMatchObject({ code: 4009 });
    phone.send({ type: "bytes", n: 4_000_000 });
    await settle();
    expect(await internal("m5", "status")).toMatchObject({ bytes: 4_000_000, people: 2 });
    phone.send({ type: "bytes", n: 4_000_000 });
    expect(await asha.out()).toEqual({ code: 4003, reason: "This month's free streaming allowance is used up." });
  });

  it("connects a host and one student directly, and goes back to Cloudflare when someone else comes", async () => {
    const can = { decode: ["av1", "vp9", "h264"], direct: true };
    const room = (m: Message) => m.room as RoomInfo;
    const asha = join(hostClaims("m7", { format: "meeting" }), { can });
    const a = String((await asha.told("welcome")).you);
    const meera = join(claims("m7", "Meera", { format: "meeting" }), { can });
    const m = String((await meera.told("welcome")).you);
    const call = room(await asha.told("room", (x) => Boolean(room(x).direct))).direct!;
    expect(call).toEqual({ id: call.id, ids: [a, m], live: false });
    asha.send({ type: "signal", call: call.id, data: { offer: "sdp" } });
    expect(await meera.told("signal")).toMatchObject({ call: call.id, data: { offer: "sdp" } });
    // The microphone goes over the direct call only. Nobody can ask Cloudflare for it.
    await meera.rtc("peer", { kinds: ["mic"] });
    const seen = await asha.told("person", (x) => Boolean((x.person as Someone).tracks.mic));
    expect((seen.person as Someone).tracks.mic!.v).toBe("peer");
    expect(await asha.rtc("pull", { tracks: [{ id: m, kind: "mic", v: "peer" }] })).toMatchObject({ tracks: [] });
    asha.send({ type: "direct", call: call.id, ok: true });
    await settle();
    expect(room(asha.heard.findLast((x) => x.type === "room")!).direct!.live).toBe(false);
    meera.send({ type: "direct", call: call.id, ok: true });
    await asha.told("room", (x) => Boolean(room(x).direct?.live));

    const ravi = join(claims("m7", "Ravi", { format: "meeting" }), { can });
    expect(room(await ravi.told("welcome"))).toMatchObject({ direct: null });
    await asha.told("room", (x) => room(x).direct === null);
    // A stranger to the call can't send anything into it.
    ravi.send({ type: "signal", call: call.id, data: { offer: "x" } });
    // Moving over, the microphone stays visible until Cloudflare has it.
    await meera.rtc("publish", { sdp: "o", tracks: [{ kind: "mic", mid: "0" }] });
    await meera.rtc("live", { kinds: ["mic"] });
    const { v } = ((await ravi.told("person", (x) => { const t = (x.person as Someone).tracks.mic; return Boolean(t && t.v !== "peer"); })).person as Someone).tracks.mic!;
    expect(await ravi.rtc("pull", { tracks: [{ id: m, kind: "mic", v }] })).toMatchObject({ tracks: [{ id: m, mid: "0" }] });
    expect(asha.heard.filter((x) => x.type === "signal")).toHaveLength(0);
    // Alone again, a new direct call starts. After three that broke, the two stay on Cloudflare.
    ravi.send({ type: "leave" });
    let last = room(await asha.told("room", (x) => Boolean(room(x).direct && room(x).direct!.id !== call.id))).direct!.id;
    for (let i = 0; i < 2; i += 1) {
      asha.send({ type: "direct", call: last, ok: false });
      const now = await asha.told("room", (x) => room(x).direct?.id !== last && asha.heard.indexOf(x) > asha.heard.findLastIndex((y) => y.type === "room" && room(y).direct?.id === last));
      if (!room(now).direct) break;
      last = room(now).direct!.id;
    }
    await settle();
    expect(room(asha.heard.findLast((x) => x.type === "room")!).direct).toBeNull();
  });

  it("changes the video settings for a host only, and drops a format somebody can't show", async () => {
    const room = (m: Message) => m.room as RoomInfo;
    const asha = join(hostClaims("m8", { options: { ...VIDEO_DEFAULTS, grid: 16 } }), { can: { decode: ["av1", "vp9"], direct: true } });
    expect(room(await asha.told("welcome"))).toMatchObject({ options: { grid: 16, saver: true }, decode: ["av1", "vp9"] });
    // An app from before these settings says nothing about itself.
    const meera = join(claims("m8", "Meera"));
    expect(room(await meera.told("welcome"))).toMatchObject({ decode: ["vp9"], direct: null });
    meera.send({ type: "host", do: "options", set: { saver: false } });
    asha.send({ type: "host", do: "options", set: { dtx: false, grid: 1000 } });
    expect(room(await meera.told("room", (x) => !room(x).options.dtx)).options).toEqual({ ...VIDEO_DEFAULTS, dtx: false });
    meera.send({ type: "codec", bad: "vp9" });
    await asha.told("room", (x) => room(x).decode.length === 0);
  });

  it("keeps someone with the link waiting until a host admits them or opens the room", async () => {
    const guest = (name: string) => claims("m9", name, { user: `guest:${name}`, member: null, name: `${name} (guest)`, full: `${name} (guest)`, direct: false, guest: true });
    const knock = (name: string, can?: object) => join(guest(name), { device: `device-${name}`, can });
    const asha = join(hostClaims("m9"), { can: { decode: [], direct: true } });
    await asha.told("welcome");
    const priya = knock("Priya", { decode: [], direct: true });
    const dev = knock("Dev");
    expect(await priya.told("wait")).toMatchObject({ why: "admit" });
    await asha.told("person", (m) => (m.person as { name: string }).name === "Dev (guest)");
    // Turned away: opening the room later does not let them back.
    const turned = (asha.heard.findLast((m) => m.type === "person" && (m.person as { name: string }).name === "Dev (guest)")!.person as { id: string }).id;
    asha.send({ type: "host", do: "deny", id: turned });
    await dev.out();
    priya.send({ type: "host", do: "open", on: true });
    asha.send({ type: "host", do: "open", on: true });
    expect((await priya.told("welcome")).room).toMatchObject({ open: true, direct: null });
    expect(await knock("Dev").told("wait")).toMatchObject({ why: "admit" });
    // New people with the link now walk in, and closing it again makes them wait.
    await knock("Isha").told("welcome");
    asha.send({ type: "host", do: "open", on: false });
    await asha.told("room", (m) => (m.room as RoomInfo).open === false);
    expect(await knock("Kabir").told("wait")).toMatchObject({ why: "admit" });
  });

  it("refuses tickets that are forged, expired or meant for the group chat", async () => {
    const good = signMeetingTicket(claims("m6", "Meera"));
    const forged = `${Buffer.from(JSON.stringify({ ...claims("m6", "Meera", { host: true }), issuedAt: Date.now(), connectBy: Date.now() + 6e4, until: Date.now() + 6e6 })).toString("base64url")}.${good.split(".")[1]}`;
    const old = signMeetingTicket(claims("m6", "Meera"), Date.now() - 10 * 60_000);
    const { signTicket } = await import("@/server/platform/chat-rooms");
    const chat = signTicket({ ...claims("m6", "Meera"), group: "g", staff: true, rules: {} } as never);
    for (const ticket of [forged, old, chat]) expect(await join(claims("m6", "Meera"), { ticket }).out()).toMatchObject({ code: 1006 });
  });
});
