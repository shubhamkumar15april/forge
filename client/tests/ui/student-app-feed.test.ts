import { describe, expect, it } from "vitest";
import { defaultSettings, readPersonal, type AppContent, type AppPersonal } from "@/lib/student-app/config";
import { buildFeed, unreadCount } from "../../student-app/src/lib/feed";

const now = Date.parse("2026-12-23T06:00:00Z");
const item = { body: null, imageRef: null, background: "brand", link: null, endsAt: null, updatedAt: "2026-12-10T06:00:00Z" };
const content: AppContent = {
  settings: defaultSettings(), banners: [], events: [], slots: [], courses: [],
  announcements: [{ id: "a1", title: "Studio closed", body: "On Sunday", publishAt: "2026-12-20T06:00:00Z", expiresAt: null }],
  items: [
    { ...item, id: "n1", kind: "notification", title: "Try the new plan", link: "screen:practice", startsAt: "2026-12-22T06:00:00Z" },
    { ...item, id: "n2", kind: "notification", title: "Not yet", startsAt: "2026-12-24T06:00:00Z" },
    { ...item, id: "s1", kind: "shoutout", title: "Stars", startsAt: "2026-12-19T06:00:00Z", people: [{ name: "Anaya R.", note: null, you: true }] },
    { ...item, id: "p1", kind: "diet", title: "Show week", startsAt: "2026-12-01T06:00:00Z", updatedAt: "2026-12-21T06:00:00Z" },
  ],
};
const me: AppPersonal = {
  student: { id: "m", code: "M-1", firstName: "Anaya", lastName: "Rao", phone: null, email: null, accessStatus: "active" },
  branch: { name: "Main", timeZone: "Asia/Kolkata", currency: "INR" }, enrolments: [], batches: [], chats: [], classes: [], attendance: [], replies: {},
  invoices: [
    { id: "i1", number: "INV-1", status: "issued", issueDate: "2026-12-01", dueDate: "2026-12-25", totalMinor: 150000, dueMinor: 100000, currency: "INR" },
    { id: "i2", number: "INV-2", status: "issued", issueDate: "2026-12-01", dueDate: "2027-01-25", totalMinor: 150000, dueMinor: 150000, currency: "INR" },
  ],
  bookings: [], leave: [{ id: "l1", fromDate: "2026-12-28", toDate: "2026-12-29", reason: "Trip", status: "approved", staffNote: "Enjoy", decidedAt: "2026-12-18T06:00:00Z" }], payments: [], online: null, autopay: null, courses: { owned: [], done: [], waiting: [] }, meetings: [],
};

describe("Notifications under the bell", () => {
  it("lists what happened, newest first, and nothing from the future", () => {
    expect(buildFeed(content, me, now).map((f) => f.title)).toEqual([
      "Try the new plan", "₹1,000 to pay", "Diet plan: Show week", "Studio closed", "You're in a shout out: Stars", "Leave approved",
    ]);
  });

  it("says when a payment arrived and when autopay failed", () => {
    const paid = { id: "p", amountMinor: 250000, currency: "INR", method: "razorpay", gatewayMethod: "upi", paidAt: "2026-12-22T08:00:00Z", refundedMinor: 0 };
    const feed = buildFeed({ ...content, items: [], announcements: [] }, { ...me, leave: [], invoices: [], payments: [paid],
      autopay: { status: "pending", url: null, amountMinor: 250000, currency: "INR", nextChargeAt: null, updatedAt: "2026-12-22T09:00:00Z" } }, now);
    expect(feed.map((f) => [f.title, f.body])).toEqual([
      ["Autopay could not collect your fee", "Your bank said no. It will be tried again by itself."], ["Payment received: ₹2,500", "Online (UPI). Thank you!"],
    ]);
  });

  it("counts only what came after the last look", () => {
    expect(unreadCount(buildFeed(content, me, now), Date.parse("2026-12-20T12:00:00Z"))).toBe(3);
  });

  it("opens copies saved before bookings and leave existed", () => {
    const old = { ...me } as Partial<AppPersonal>;
    delete old.bookings;
    delete old.leave;
    expect(() => buildFeed({ ...content, items: [] }, readPersonal(old as AppPersonal), now)).not.toThrow();
  });
});
