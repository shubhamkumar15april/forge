import { describe, expect, it, vi } from "vitest";
import { remindersFor } from "../../student-app/src/lib/reminders";
import { recordingName } from "@/lib/meetings/folder";
import { arrange, fitGrid, pageOf, pageSize, recordScene } from "@/lib/meetings/layout";
import { bestLayer, cameraLayers, codecOrder, pickCodec, screenLayers, tuneOpus, tuneParts } from "@/lib/meetings/quality";
import { withLength } from "@/lib/meetings/recorder";
import { VIDEO_DEFAULTS, videoOptions, type Person, type RoomInfo } from "@/lib/meetings/types";
import type { AppMeeting } from "@/lib/student-app/config";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

const person = (id: string, extra: Partial<Person> = {}): Person => ({ id, name: id, host: false, waiting: false, hand: 0, mic: false, tracks: {}, may: {}, ...extra });
const cam = { cam: { v: "1", layers: ["a", "b", "c"] } };
const screen = { screen: { v: "2", layers: [] } };
const room = (extra: Partial<RoomInfo> = {}) => ({ title: "Salsa", format: "class", quality: "standard", may: { mic: false, cam: true, screen: false, chat: true }, locked: false, spotlight: null, recording: null, startedAt: 0, options: VIDEO_DEFAULTS, decode: ["av1", "vp9"], direct: null, ...extra }) as RoomInfo;
const keys = (tiles: { key: string }[]) => tiles.map((t) => t.key);

describe("what a live class shows", () => {
  const people = [person("meera", { tracks: cam }), person("asha", { host: true, tracks: cam }), person("ravi", { tracks: cam }), person("tara", { waiting: true })];
  const view = (extra: object = {}) => arrange({ room: room(), people, you: "meera", host: false, pinned: null, speaker: false, talking: null, ...extra });

  it("shows students the host, and hosts everyone who is in", () => {
    expect(keys(view().main)).toEqual(["asha/cam"]);
    expect(keys(view({ you: "asha", host: true }).main)).toEqual(["meera/cam", "ravi/cam"]);
    expect(keys(view({ room: room({ format: "meeting" }) }).main)).toEqual(["asha/cam", "ravi/cam"]);
  });
  it("puts a spotlighted student and a student's shared screen large for everyone", () => {
    expect(view({ room: room({ spotlight: "ravi" }) })).toMatchObject({ main: [{ key: "ravi/cam" }], side: [{ key: "asha/cam" }] });
    const sharing = [people[0]!, people[1]!, person("ravi", { tracks: { ...cam, ...screen } })];
    expect(view({ people: sharing })).toMatchObject({ main: [{ key: "ravi/screen" }], side: [{ key: "asha/cam" }] });
  });
  it("records the host and shared screens, and students only when asked", () => {
    expect(keys(recordScene(room(), people, null, false).main)).toEqual(["asha/cam"]);
    expect(recordScene(room(), people, null, false).side).toEqual([]);
    expect(keys(recordScene(room(), people, "ravi", true).side)).toEqual(["ravi/cam", "meera/cam"]);
  });
  it("fits the tiles and asks for no more picture than the tile needs", () => {
    expect(fitGrid(4, 1600, 900).columns).toBe(2);
    expect(fitGrid(2, 400, 800).columns).toBe(1);
    expect(["a", "b", "c"].map((_, i) => bestLayer(["a", "b", "c"], [900, 400, 120][i]!, true, "standard"))).toEqual(["a", "b", "c"]);
  });
  it("sets music sound to stereo", () => {
    expect(tuneOpus("a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n", { music: true, dtx: true })).toContain("stereo=1");
  });
  it("shows one page of a big class and brings whoever speaks onto the first", () => {
    const many = arrange({ room: room({ format: "meeting" }), people: [person("asha", { host: true }), ...Array.from({ length: 19 }, (_, i) => person(`s${i}`))], you: "", host: true, pinned: null, speaker: false, talking: null }).main;
    expect(keys(pageOf(many, 0, 9, []))).toHaveLength(9);
    const first = keys(pageOf(many, 0, 9, ["s15", "s2"]));
    expect(first).toHaveLength(9);
    expect(first).toEqual(expect.arrayContaining(["asha/cam", "s15/cam", "s2/cam"]));
    // Nobody is lost or shown twice over all the pages.
    const all = [0, 1, 2].flatMap((page) => keys(pageOf(many, page, 9, ["s15", "s18", "s2"])));
    expect(new Set(all).size).toBe(20);
    expect([pageSize(9, false), pageSize(9, true), pageSize(25, true)]).toEqual([9, 4, 8]);
  });
});

describe("saving data", () => {
  const track = { getSettings: () => ({ width: 1280, height: 720 }) } as MediaStreamTrack;
  const who = { host: true, quality: "standard" as const, codec: "vp9" as const, direct: false };
  it("sends fewer bits with the data saver and the original without it", () => {
    const [full] = cameraLayers(track, { ...who, saver: false });
    const [saved] = cameraLayers(track, { ...who, saver: true });
    expect(full).toMatchObject({ rid: "a", maxBitrate: 1_500_000, maxFramerate: 30, scaleResolutionDownBy: 1 });
    expect(saved).toMatchObject({ rid: "a", maxBitrate: 840_000, maxFramerate: 24, scaleResolutionDownBy: 1 });
    // The older format needs more for the same picture.
    expect(cameraLayers(track, { ...who, saver: true, codec: "vp8" })[0]!.maxBitrate).toBe(1_200_000);
    expect(screenLayers({ ...VIDEO_DEFAULTS }, false, "av1")[0]!.maxFramerate).toBe(5);
    expect(screenLayers({ ...VIDEO_DEFAULTS, screenFps: 30 }, false, "av1")[0]!.maxFramerate).toBe(30);
  });
  it("sends one size in a direct call, as large for a student as for the host", () => {
    const layers = cameraLayers(track, { ...who, host: false, direct: true, saver: true });
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({ maxBitrate: 840_000, scaleResolutionDownBy: 1 });
    expect(layers[0]).not.toHaveProperty("rid");
  });
  it("picks a format this browser can send and keeps the others as a way out", () => {
    expect(pickCodec(["av1", "vp9"], ["vp8", "vp9"])).toBe("vp9");
    expect(pickCodec([], ["vp8", "vp9"])).toBe("vp8");
    const list = [{ mimeType: "video/VP8" }, { mimeType: "video/VP9", sdpFmtpLine: "profile-id=2" }, { mimeType: "video/VP9", sdpFmtpLine: "profile-id=0" }];
    expect(codecOrder(list, "vp9").map((c) => c.sdpFmtpLine ?? c.mimeType)).toEqual(["profile-id=0", "video/VP8", "profile-id=2"]);
  });
  it("sets the sound of each part on its own", () => {
    const part = "m=audio 9 X 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10\r\n";
    const [, speech, song] = tuneParts(`v=0\r\n${part}${part}`, (i) => ({ music: i === 1, dtx: true })).split("m=audio");
    expect(speech).toContain("usedtx=1");
    expect(speech).toContain("stereo=0");
    expect(song).toContain("usedtx=0");
    expect(song).toContain("stereo=1");
  });
  it("fills in settings that are missing or make no sense", () => {
    expect(videoOptions(null)).toEqual(VIDEO_DEFAULTS);
    expect(videoOptions({ saver: false, grid: 7, screenFps: 15 })).toEqual({ ...VIDEO_DEFAULTS, saver: false, screenFps: 15 });
  });
});

describe("recordings", () => {
  it("gives the file a name every computer accepts", () => {
    expect(recordingName('Kathak: "Level 1/2"?', new Date(2026, 11, 30, 18, 5))).toBe("Kathak Level 1 2 2026-12-30 18-05");
  });
  it("writes the real length into the film's header", () => {
    const mvhd = new Uint8Array(108);
    const view = new DataView(mvhd.buffer);
    view.setUint32(0, 108); mvhd.set([109, 118, 104, 100], 4); view.setUint32(20, 1000);
    const moov = new Uint8Array(116);
    new DataView(moov.buffer).setUint32(0, 116); moov.set([109, 111, 111, 118], 4); moov.set(mvhd, 8);
    const [edit] = withLength(moov, 90);
    expect(edit!.offset).toBe(32);
    expect(new DataView(edit!.bytes.buffer).getUint32(0)).toBe(90_000);
  });
});

it("rings before a class and at its start, but not for one that is cancelled", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  const base: AppMeeting = { id: "mtg_1", title: "Salsa", details: null, format: "class", startsAt: "2026-12-30T12:00:00Z", endsAt: "2026-12-30T13:00:00Z", remindMinutes: 60, status: "scheduled", createdAt: "2026-12-29T10:00:00Z", host: "Asha" };
  const rings = remindersFor([base, { ...base, id: "mtg_2", status: "cancelled" }], now);
  expect(rings.map((r) => [new Date(r.at).toISOString(), r.title, r.href])).toEqual([
    ["2026-12-30T11:00:00.000Z", "Salsa starts in 1 hour", "#/live/mtg_1"], ["2026-12-30T12:00:00.000Z", "Salsa is starting", "#/live/mtg_1"]]);
  expect(remindersFor([base], Date.parse("2026-12-30T11:30:00Z"))).toHaveLength(1);
});
