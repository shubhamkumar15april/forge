// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { parseHave, settingsInput } from "@/server/features/student-app";
import { itemData } from "@/server/features/student-app-items";
import { previewItem } from "@/lib/student-app/admin-api";
import { slotDays, slotTimes } from "@/lib/student-app/time";
import { presign } from "@/server/platform/r2";
import { sectionForApiPath } from "@/lib/access/sections";
import { defaultSettings, isAnimationRef, isButtonTarget, isImageRef, normalizeSettings, SECTION_TYPES } from "@/lib/student-app/config";

describe("Student app design", () => {
  it("accepts the default design and refuses unknown sections, repeats and unsafe links", () => {
    const design = defaultSettings();
    expect(settingsInput({ ...design })).toEqual(design);
    const section = design.sections[0]!;
    expect(() => settingsInput({ ...design, sections: [section, section] })).toThrow(/once/);
    expect(() => settingsInput({ ...design, sections: [{ ...section, type: "ads" }] })).toThrow();
    expect(() => settingsInput({ ...design, links: [{ label: "Hi", icon: "link", url: "javascript:alert(1)" }] })).toThrow(/https/);
    expect(() => settingsInput({ ...design, motion: { ...design.motion, bannerSeconds: 99 } })).toThrow();
  });

  it("keeps saved order and adds sections that were invented later, so old designs still open", () => {
    const { sections } = normalizeSettings({ sections: [{ type: "fees", visible: false, title: "Dues" }, { type: "gone", visible: true }], motion: null, links: "x" });
    expect(sections[0]).toEqual({ type: "fees", visible: false, title: "Dues" });
    expect(sections.map((s) => s.type).sort()).toEqual(SECTION_TYPES.map((s) => s.type).sort());
  });

  it("keeps a way home in the side menu and refuses unsafe menu links and repeated cards", () => {
    const design = defaultSettings();
    const menu = [{ target: "screen:fees", label: "Payment", icon: "wallet", visible: true }, { target: "https://youtube.com/@academy", label: "Videos", icon: "video", visible: true }];
    const saved = settingsInput({ ...design, menu, cards: [{ key: "balance", label: "Dues", visible: true }], look: { theme: "dark", cards: "academy", font: "friendly", size: "small" } });
    expect(saved.menu[0]).toMatchObject({ target: "screen:home", visible: true });
    // Courses and live classes show up in menus saved before they existed, until staff hide them.
    expect(saved.menu.filter((m) => m.visible).map((m) => m.label)).toEqual(["Home", "Payment", "Videos", "Courses", "Live classes"]);
    expect(saved.cards.filter((c) => c.visible)).toEqual([{ key: "balance", label: "Dues", visible: true }]);
    expect(saved.look).toEqual({ theme: "dark", cards: "academy", font: "friendly", size: "small" });
    expect(settingsInput({ ...design, menu: [{ ...design.menu[0]!, visible: false }] }).menu[0]!.visible).toBe(true);
    expect(() => settingsInput({ ...design, menu: [{ ...menu[1]!, target: "javascript:alert(1)" }] })).toThrow(/https/);
    expect(() => settingsInput({ ...design, cards: [design.cards[0]!, design.cards[0]!] })).toThrow(/once/);
  });

  it("keeps payment and chat rules, and refuses a mistyped UPI ID", () => {
    const design = defaultSettings();
    const extras = { pay: { upiId: "academy@okhdfcbank", payee: "Natya Academy", note: null }, chat: { students: { text: true, links: false, pictures: true, videos: false, files: false }, groups: {}, academyGroup: false }, leave: { note: "Ask two days before." } };
    expect(settingsInput({ ...design, extras }).extras).toEqual(extras);
    expect(() => settingsInput({ ...design, extras: { ...extras, pay: { ...extras.pay, upiId: "academy@ok hdfc" } } })).toThrow(/UPI/);
    // Designs saved before these settings existed: students may write and share links, nothing else.
    expect(normalizeSettings({ sections: [] }).extras.chat.students).toEqual({ text: true, links: true, pictures: false, videos: false, files: false });
  });

  it("only allows safe pictures, animations and button targets", () => {
    expect(isImageRef("https://example.com/a.jpg")).toBe(true);
    expect(isImageRef("http://example.com/a.jpg")).toBe(false);
    expect(isImageRef("data:image/svg+xml,x")).toBe(false);
    expect(isAnimationRef("confetti")).toBe(true);
    expect(isAnimationRef("unknown")).toBe(false);
    expect(isButtonTarget("screen:events")).toBe(true);
    expect(isButtonTarget("javascript:alert(1)")).toBe(false);
  });
});

describe("Shout outs, plans and videos", () => {
  it("keeps only what belongs to each kind", () => {
    const line = { name: "Tatkar", detail: "3 rounds", link: "https://example.com/v" };
    expect(itemData("practice", { sections: [{ heading: "Monday", days: [3, 1, 1], items: [line] }], people: [] })).toEqual({ sections: [{ heading: "Monday", days: [1, 3], items: [line] }] });
    expect(itemData("notification", { group: "x" })).toEqual({});
    expect(() => itemData("diet", { sections: [] })).toThrow(/meal/);
    expect(() => itemData("practice", { sections: [{ heading: "Monday", days: [8], items: [line] }] })).toThrow();
    expect(() => itemData("practice", { sections: [{ heading: "Monday", days: [], items: [{ ...line, link: "javascript:alert(1)" }] }] })).toThrow(/https/);
    expect(() => itemData("shoutout", { people: [{ memberId: "m1" }, { memberId: "m1" }] })).toThrow(/once/);
  });

  it("shows other students by first name and initial in the preview", () => {
    const base = { id: "i", kind: "shoutout" as const, title: "Stars", body: null, imageRef: null, background: "night", link: null, targets: ["all"], startsAt: "2026-12-20T00:00:00Z", endsAt: null, status: "published" as const };
    const item = previewItem({ ...base, data: { ranked: true, people: [{ memberId: "a", note: null }, { memberId: "b", note: "New" }] } }, { a: "Tanvi Devi Rao (M-1)", b: "Kabir (M-2)" });
    expect(item.people?.map((p) => p.name)).toEqual(["Tanvi R.", "Kabir"]);
  });
});

describe("Slot times", () => {
  const slot = { id: "s", name: "Practice", details: null, instructor: null, room: null, weekdays: [1, 3], startTime: "16:00", endTime: "18:30", slotMinutes: 60, places: 1, daysAhead: 7, cancelHours: 2, maxActive: 1, closedDays: ["2026-12-28"] };
  it("offers whole slots in the academy's time zone, and skips closed days", () => {
    expect(slotDays(slot, "2026-12-23")).toEqual(["2026-12-23", "2026-12-30"]);
    expect(slotTimes(slot, "2026-12-23", "Asia/Kolkata")).toEqual(["2026-12-23T10:30:00.000Z", "2026-12-23T11:30:00.000Z"]);
  });
  it("keeps the wall time across a clock change", () => {
    expect(slotTimes(slot, "2026-10-23", "Europe/London")[0]).toBe("2026-10-23T15:00:00.000Z");
    expect(slotTimes(slot, "2026-10-26", "Europe/London")[0]).toBe("2026-10-26T16:00:00.000Z");
  });
});

describe("Student app API", () => {
  it("treats an unreadable list of held parts as holding nothing", () => {
    expect(parseHave(null)).toEqual({ brand: null, content: null, me: null });
    expect(parseHave("brand.4,content.0a1b,me.ff")).toEqual({ brand: 4, content: "0a1b", me: "ff" });
    expect(parseHave("brand.x,content.' OR 1=1,me.")).toEqual({ brand: null, content: null, me: null });
    expect(parseHave("brand.abc").brand).toBeNull();
  });

  it("lets only managers design, and only students sync and reply", () => {
    const access = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)?.access;
    for (const [method, path] of [["GET", "/app/content"], ["PUT", "/app/settings"], ["POST", "/app/banners"], ["POST", "/app/events"], ["POST", "/app/media"],
      ["GET", "/app/items"], ["POST", "/app/items"], ["DELETE", "/app/items/{id}"], ["POST", "/app/slots"], ["PATCH", "/app/slots/{id}"], ["GET", "/app/bookings"], ["GET", "/app/leave"], ["PATCH", "/app/leave/{id}"]] as const) {
      expect(access(method, path)).toEqual(["owner", "manager"]);
    }
    expect(access("GET", "/app/sync")).toEqual(["member"]);
    expect(access("PUT", "/app/events/{id}/reply")).toEqual(["member"]);
    for (const [method, path] of [["GET", "/app/slots/{id}/taken"], ["POST", "/app/slots/{id}/bookings"], ["POST", "/app/leave"], ["POST", "/app/leave/{id}/cancel"]] as const) expect(access(method, path)).toEqual(["member"]);
    expect(sectionForApiPath("/app/banners/{id}")).toBe("student_app");
  });

  it("signs R2 links the same way the AWS SDK does", () => {
    const store = { accountId: "a".repeat(32), bucket: "forge-media", accessKeyId: "AKID", secretAccessKey: "SECRET" };
    const now = new Date("2026-12-21T10:00:00Z");
    const signature = (url: string) => new URL(url).searchParams.get("X-Amz-Signature");
    expect(signature(presign(store, "PUT", "media/b_1/abc.webp", { expiresSeconds: 300, now, headers: { "content-type": "image/webp", "content-length": "1234" } }))).toBe("065115e4d2cb37bc39b669cd12fbbe601c591359bcefbec0a9ea2bbb75293a61");
    expect(signature(presign(store, "GET", "media/b_1/abc.webp", { expiresSeconds: 300, now }))).toBe("b1dd0ceb60108f7215f0e9c965e2623d20ce4465fff175ede05697790bb5192b");
  });
});
