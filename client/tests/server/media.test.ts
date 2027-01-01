// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { alreadySmall, fileSize, planVideo, savedText } from "@/lib/media/plan";
import { cleanJpeg, cleanMp4 } from "@/lib/media/metadata";
import { deleteObject, listObjects, presign } from "@/server/platform/r2";
import { settingsInput } from "@/server/features/student-app";
import { defaultSettings, groupRules, isImageRef, isUploadedVideo, isVideoRef, MEDIA_KEY } from "@/lib/student-app/config";

const minute = { durationSeconds: 60, frameRate: 30 };

describe("Video shrinking plan", () => {
  it("turns a 1 GB phone recording into about a tenth, keeping its shape", () => {
    const source = { width: 1920, height: 1080, frameRate: 30, durationSeconds: 8 * 60, bytes: 1_000_000_000 };
    const plan = planVideo(source);
    expect(plan).toMatchObject({ width: 1280, height: 720, frameRate: null, videoBitrate: 1_600_000 });
    expect(plan.estimatedBytes).toBeLessThan(105_000_000);
    expect(planVideo({ ...source, width: 1080, height: 1920 })).toMatchObject({ width: 720, height: 1280 });
  });

  it("never makes a small video bigger, and caps slow motion at 60 frames", () => {
    const tiny = { ...minute, width: 640, height: 360, bytes: 3_000_000 };
    const plan = planVideo(tiny);
    expect(plan).toMatchObject({ width: 640, height: 360 });
    expect(plan.videoBitrate).toBeLessThanOrEqual(360_000);
    expect(alreadySmall(tiny, plan)).toBe(true);
    expect(planVideo({ ...minute, width: 1920, height: 1080, frameRate: 240, bytes: 900_000_000 })).toMatchObject({ frameRate: 60, videoBitrate: 2_262_742 });
    const big = { ...minute, width: 1280, height: 720, bytes: 100_000_000 };
    expect(alreadySmall(big, planVideo(big))).toBe(false);
  });

  it("says sizes the way people read them", () => {
    expect([fileSize(500), fileSize(325_000), fileSize(5_200_000), fileSize(61_000_000), fileSize(1_500_000_000)]).toEqual(["1 KB", "325 KB", "5.2 MB", "61 MB", "1.5 GB"]);
    expect(savedText(61_000_000, 5_200_000)).toBe("61 MB, now 5.2 MB (91% smaller)");
    expect(savedText(400_000, 400_000)).toBe("400 KB");
  });
});

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const text = async (blob: Blob) => new TextDecoder("latin1").decode(await blob.arrayBuffer());
const segment = (marker: number, body: Uint8Array) => bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255], [...body]);
const box = (type: string, ...body: Uint8Array[]) => {
  const inner = body.flatMap((b) => [...b]);
  return bytes([0, 0, (inner.length + 8) >> 8, (inner.length + 8) & 255], type, inner);
};

describe("Originals sent in HD", () => {
  it("drop the place and phone from a JPEG but keep which way up it is and the picture itself", async () => {
    const exif = bytes("Exif\0\0MM", [0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0], "GPS-19.07N-72.87E");
    const scan = bytes([0xff, 0xda, 0, 2, 1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]);
    const photo = bytes([0xff, 0xd8], [...segment(0xe1, exif)], [...segment(0xfe, bytes("taken by Asha"))], [...segment(0xdb, bytes([9, 9]))], [...scan], [0xff, 0xd9], "hidden motion clip");
    const clean = await text(new Blob(cleanJpeg(photo)));
    expect(clean).not.toMatch(/GPS|Asha|hidden/);
    expect(clean).toContain(String.fromCharCode(...scan, 0xff, 0xd9));
    const orientation = clean.indexOf("Exif");
    expect(clean.charCodeAt(orientation + 6 + 8 + 2 + 9)).toBe(6);
    expect(() => cleanJpeg(bytes("not a photo"))).toThrow(/picture/);
  });

  it("blank the details block of an MP4 without moving anything", async () => {
    const place = box("udta", box("\xa9xyz", bytes("+19.0760+072.8777/")));
    const file = bytes([...box("ftyp", bytes("isom"))], [...box("moov", box("mvhd", bytes("times")), box("trak", box("meta", bytes("phone model"))), place)], [...box("mdat", bytes("frames udta stays"))]);
    const clean = (await cleanMp4(new Blob([file])))!;
    expect(clean.size).toBe(file.length);
    const after = await text(clean);
    expect(after).not.toMatch(/19\.0760|phone model/);
    expect(after).toContain("times");
    expect(after).toContain("frames udta stays");
    expect(await cleanMp4(new Blob([bytes("RIFF....AVI LIST")]))).toBeNull();
  });
});

describe("Stored files", () => {
  const store = { accountId: "a".repeat(32), bucket: "forge-media", accessKeyId: "AKID", secretAccessKey: "SECRET" };
  afterEach(() => vi.unstubAllGlobals());

  it("accepts uploaded videos as videos only", () => {
    const key = `media/b_1/${"a".repeat(32)}.mp4`;
    expect(MEDIA_KEY.test(key)).toBe(true);
    expect([isUploadedVideo(key), isVideoRef(key), isImageRef(key)]).toEqual([true, true, false]);
    expect(isVideoRef("javascript:alert(1)")).toBe(false);
  });

  it("lists every page of the bucket", async () => {
    const page = (key: string, next?: string) => `<ListBucketResult><Contents><Key>${key}</Key><LastModified>2026-12-01T00:00:00.000Z</LastModified><Size>5</Size></Contents>${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}</ListBucketResult>`;
    const asked: URL[] = [];
    const methods: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      methods.push(init?.method ?? "GET");
      asked.push(new URL(url));
      return new Response(asked.length === 1 ? page("media/b_1/a&amp;b", "t+1=") : page("media/b_1/c"));
    }));
    expect(await listObjects(store, "media/")).toEqual(["media/b_1/a&b", "media/b_1/c"].map((key) => ({ key, bytes: 5, modified: Date.parse("2026-12-01") })));
    expect(asked[0]!.pathname).toBe("/forge-media");
    expect(asked[1]!.searchParams.get("continuation-token")).toBe("t+1=");
    await deleteObject(store, "media/b_1/c");
    expect(asked[2]!.pathname).toBe("/forge-media/media/b_1/c");
    expect(methods).toEqual(["GET", "GET", "DELETE"]);
  });

  it("signs listing and deleting the same way the AWS SDK does", () => {
    const now = new Date("2026-12-21T10:00:00Z");
    const signature = (url: string) => new URL(url).searchParams.get("X-Amz-Signature");
    expect(signature(presign(store, "GET", "", { expiresSeconds: 60, now, query: { "list-type": "2", prefix: "media/", "continuation-token": "t+1=" } }))).toBe("89d650424f89a0ae271cc1dc2a6c75dd4aa7208320a11235327df5c3e623afd6");
    expect(signature(presign(store, "DELETE", "media/b_1/abc.mp4", { expiresSeconds: 60, now }))).toBe("e8b451777b9ed536661eeaaed4c5a9c1cad4ae14d0838561add9aceeeb8ff810");
  });
});

describe("Photo and video rules by group", () => {
  const design = defaultSettings();
  const chat = { ...design.extras.chat, groups: { bat_1: { pictures: true, videos: false } } };

  it("lets one group differ from the rest", () => {
    expect(groupRules(chat, "bat_1")).toMatchObject({ pictures: true, videos: false, text: true });
    expect(groupRules(chat, "bat_2")).toEqual(chat.students);
    expect(settingsInput({ ...design, extras: { ...design.extras, chat } }).extras.chat).toEqual(chat);
  });

  it("refuses rules that are not rules", () => {
    const save = (groups: unknown) => () => settingsInput({ ...design, extras: { ...design.extras, chat: { ...chat, groups } } });
    expect(save({ "bad id!": { pictures: true, videos: true } })).toThrow(/group/);
    expect(save({ bat_1: { pictures: "yes", videos: true } })).toThrow();
    expect(save(Object.fromEntries(Array.from({ length: 81 }, (_, i) => [`bat_${i}`, { pictures: true, videos: true }])))).toThrow(/at most 80/);
  });
});
