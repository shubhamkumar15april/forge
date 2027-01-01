import type { AppBrand, AppCourse, AppContent, AppPersonal, ThemeChoice } from "@/lib/student-app/config";
import { readContent } from "@/lib/student-app/config";
import { keepFiles } from "./files";
import { markPreview } from "./mode";
import { setState } from "./store";

/** Message the App designer page sends whenever the admin changes something. */
export interface PreviewMessage { type: "forge-preview"; brand: AppBrand; content: AppContent; theme: ThemeChoice | null }

/** Draws unsaved designs with a made-up student. Reads and writes nothing on the phone or server. */
export function startPreview() {
  markPreview();
  keepFiles(false);
  window.addEventListener("message", (event: MessageEvent<PreviewMessage>) => {
    if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== "forge-preview") return;
    const { brand, content, theme } = event.data;
    setState({ phase: "ready", online: true, theme, brand, content: { ...readContent(content), courses: SAMPLE_COURSES }, me: sampleStudent(content) });
  });
  window.parent.postMessage({ type: "forge-preview-ready", builtAt: __BUILT_AT__ }, location.origin);
}

const lesson = (id: string, section: string, title: string, minutes: number, preview = false) =>
  ({ id, section, title, notes: null, preview, videoId: id, seconds: minutes * 60, bytes: minutes * 38_000_000 });
const SAMPLE_COURSES: AppCourse[] = [
  { id: "crs1", title: "Kathak foundations", summary: "Footwork, hand gestures and your first tukda, taught slowly.", imageRef: null, background: "night", priceMinor: 149900, currency: "INR", accessDays: null, onSale: true, createdAt: "2026-01-01T00:00:00Z",
    lessons: [lesson("l1", "Week 1: Footwork", "Standing and counting", 9, true), lesson("l2", "Week 1: Footwork", "Tatkar in four speeds", 14), lesson("l3", "Week 2: Hands and eyes", "Hastaks you will use every day", 12)] },
  { id: "crs2", title: "Hip-hop grooves at home", summary: "Ten-minute grooves you can practise in a small room.", imageRef: null, background: "ocean", priceMinor: 79900, currency: "INR", accessDays: 180, onSale: true, createdAt: "2026-01-01T00:00:00Z",
    lessons: [lesson("l4", "Grooves", "Bounce and rock", 10, true), lesson("l5", "Grooves", "Two-step variations", 11)] },
];

function sampleStudent(content: AppContent): AppPersonal {
  const at = (days: number, hour: number, minute = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hour, minute, 0, 0);
    return date.toISOString();
  };
  const day = (offset: number) => at(offset, 12).slice(0, 10);
  const session = (id: string, days: number, name: string, hour: number, room: string) => ({
    id, name, room, startsAt: at(days, hour), endsAt: at(days, hour + 1), status: "scheduled", mode: "in_person", meetingUrl: null,
    instructor: "Meera Nair", booking: null, batchId: name === "Kathak Juniors" ? "b1" : null,
  });
  return {
    student: { id: "preview", code: "M-000123", firstName: "Anaya", lastName: "Rao", phone: null, email: "student@example.com", accessStatus: "active" },
    branch: { name: "Main studio", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, currency: "INR" },
    enrolments: [{ id: "e1", plan: "Monthly Kathak", startDate: day(-20), endDate: day(10), status: "active", totalMinor: 250000, paidMinor: 150000, currency: "INR" }],
    invoices: [{ id: "i1", number: "INV-0042", status: "open", issueDate: day(-2), dueDate: day(5), totalMinor: 250000, dueMinor: 100000, currency: "INR" }],
    batches: [{ id: "b1", name: "Kathak Juniors", style: "Kathak", color: "#C81E5A", level: "Beginner", weekdays: [2, 4, 6], startTime: "17:30", durationMinutes: 60, room: "Studio A", instructor: "Meera Nair" }],
    chats: [{ id: "b1", name: "Kathak Juniors" }],
    classes: [session("c1", 1, "Kathak Juniors", 17, "Studio A"), session("c2", 3, "Hip-hop Teens", 18, "Studio B"), session("c3", 4, "Kathak Juniors", 17, "Studio A")],
    attendance: [1, 3, 5, 8, 10].map((n) => day(-n)),
    replies: {},
    bookings: content.slots.slice(0, 1).map((slot) => ({
      id: "bk1", slotId: slot.id, name: slot.name, room: slot.room, instructor: slot.instructor, startsAt: at(2, 18), endsAt: at(2, 19), status: "booked", cancelHours: slot.cancelHours, updatedAt: at(-1, 10),
    })),
    leave: [{ id: "l1", fromDate: day(-9), toDate: day(-7), reason: "Family wedding", status: "approved", staffNote: "Enjoy! Practise the first section.", decidedAt: at(-12, 11) }],
    payments: [{ id: "p1", amountMinor: 150000, currency: "INR", method: "razorpay", gatewayMethod: "upi", paidAt: at(-1, 9), refundedMinor: 0 }],
    online: { pay: true, autopay: true },
    autopay: null,
    courses: { owned: [{ courseId: "crs1", endsAt: null }], done: ["l1"], waiting: [] },
    meetings: [
      { id: "lv1", title: "Kathak footwork, online", details: "Wear your ghungroo and keep two metres free.", format: "class", startsAt: at(1, 18), endsAt: at(1, 19), remindMinutes: 15, status: "scheduled", createdAt: at(-1, 12), host: "Meera Nair" },
      { id: "lv2", title: "Recital briefing", details: null, format: "broadcast", startsAt: at(4, 11), endsAt: at(4, 12), remindMinutes: 60, status: "scheduled", createdAt: at(-2, 12), host: "Asha Menon" },
    ],
  };
}
