import type {
  AdminBanner, AdminBooking, AdminContent, AdminEvent, AdminItem, AdminLeave, AdminSlot, BannerInput, EventInput, EventReply, ItemInput, SlotInput, StudentNames, Uploaded,
} from "@/lib/student-app/admin-api";
import { defaultSettings, normalizeSettings, type AppSettings } from "@/lib/student-app/config";

/** Browser-only App designer data for demo mode. */
const KEY = "forge.demo.student-app.v3";
type DemoContent = AdminContent & { items: AdminItem[]; slots: AdminSlot[]; bookings: AdminBooking[]; leave: AdminLeave[] };

function seed(): DemoContent {
  const inDays = (days: number, hour: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const banner = (id: string, sortOrder: number, patch: Partial<BannerInput>): AdminBanner => ({
    id, sortOrder, version: 1, title: "", body: null, imageRef: null, background: "brand", animationRef: null, buttonLabel: null,
    buttonTarget: null, audience: "all", audienceId: null, startsAt: inDays(-1, 9), endsAt: null, status: "published", ...patch,
  });
  const event = (id: string, days: number, hour: number, patch: Partial<EventInput> & { goingCount?: number }): AdminEvent => ({
    id, version: 1, goingCount: 0, title: "", description: null, venue: null, imageRef: null, background: "brand", animationRef: null,
    audience: "all", audienceId: null, startsAt: inDays(days, hour), endsAt: inDays(days, hour + 3), repliesOpen: true, status: "published", ...patch,
  });
  const item = (id: string, kind: ItemInput["kind"], title: string, patch: Partial<ItemInput>): AdminItem => ({
    id, kind, title, version: 1, body: null, imageRef: null, background: "brand", link: null, data: {}, targets: ["all"], startsAt: inDays(-2, 9), endsAt: null,
    status: "published", updatedAt: inDays(-2, 9), ...patch,
  });
  const line = (name: string, detail: string | null = null) => ({ name, detail, link: null });
  const day = (days: number) => inDays(days, 12).slice(0, 10);
  const leave = (id: string, from: number, to: number, reason: string, memberId: string, memberCode: string, memberName: string, patch: Partial<AdminLeave> = {}): AdminLeave =>
    ({ id, fromDate: day(from), toDate: day(to), reason, status: "pending", staffNote: null, decidedAt: null, version: 1, createdAt: inDays(-1, 10), memberId, memberCode, memberName, ...patch });
  return {
    items: [
      item("itm_demo1", "shoutout", "Stars of the month", { body: "Never missed a class and helped everyone else keep count.", background: "night",
        data: { ranked: true, people: [{ memberId: "m_12", note: "12 of 12 classes" }, { memberId: "m_02", note: "Cleanest footwork" }, { memberId: "m_11", note: "Most improved" }] }, targets: ["batch:bat_demo2"] }),
      item("itm_demo2", "shoutout", "First solo on stage", { body: "A calm, confident performance at the winter show.", background: "sunset", data: { ranked: false, people: [{ memberId: "m_04", note: null }] } }),
      item("itm_demo3", "practice", "Recital practice", { body: "Twenty minutes a day until the recital. Stop if anything hurts.", targets: ["batch:bat_demo1"], data: { sections: [
        { heading: "Footwork", days: [1, 3, 5], items: [line("Warm-up", "5 minutes"), line("Tatkar in four speeds", "3 rounds"), line("Chakkars", "10 each side")] },
        { heading: "Expression", days: [2, 4], items: [line("Abhinaya in front of a mirror", "10 minutes"), line("Full recital piece", "2 run-throughs")] },
        { heading: "Stretch and rest", days: [6, 7], items: [line("Hip openers", "2 minutes each side"), line("Watch your last recording")] },
      ] } }),
      item("itm_demo4", "diet", "Show week meals", { body: "Drink at least two litres of water a day.", data: { sections: [
        { heading: "Breakfast, 8 am", days: [], items: [line("Vegetable poha with peanuts", "1 bowl"), line("Banana")] },
        { heading: "Lunch, 1 pm", days: [], items: [line("Dal, rice and sabzi"), line("Curd", "1 cup")] },
        { heading: "Before class, 4 pm", days: [], items: [line("Handful of dates and almonds")] },
        { heading: "Dinner, 8 pm", days: [], items: [line("2 rotis with paneer", "Swap paneer for eggs if you like"), line("Cucumber salad")] },
      ] } }),
      item("itm_demo5", "video", "Tatkar: the four speeds", { body: "Start slow. Speed comes last.", link: "https://example.com/videos/tatkar", background: "night", data: { group: "Kathak basics" } }),
      item("itm_demo6", "video", "Chakkars without getting dizzy", { link: "https://example.com/videos/chakkars", background: "ocean", data: { group: "Kathak basics" } }),
      item("itm_demo7", "video", "Hip-hop groove warm-up", { link: "https://example.com/videos/groove", background: "sunset", data: { group: "Warm-ups" } }),
      item("itm_demo8", "notification", "New practice plan for the recital", { body: "Twenty minutes a day. Tick each line as you go.", link: "screen:practice", startsAt: inDays(-1, 18) }),
    ],
    slots: [
      { id: "slt_demo1", version: 1, upcoming: 2, name: "Personal training", details: "One hour with an instructor, just you.", instructor: "Meera Nair", room: "Studio B", weekdays: [1, 2, 3, 4, 5, 6], startTime: "16:00", endTime: "20:00", slotMinutes: 60, places: 1, daysAhead: 14, cancelHours: 4, maxActive: 2, closedDays: [], targets: ["all"], status: "active" },
      { id: "slt_demo2", version: 1, upcoming: 0, name: "Studio practice", details: "The studio is open for practice. Bring your own music.", instructor: null, room: "Studio A", weekdays: [6, 7], startTime: "10:00", endTime: "13:00", slotMinutes: 60, places: 8, daysAhead: 10, cancelHours: 1, maxActive: 3, closedDays: [], targets: ["all"], status: "active" },
    ],
    bookings: [
      { id: "sbk_demo1", slotId: "slt_demo1", name: "Personal training", startsAt: inDays(1, 17), endsAt: inDays(1, 18), memberId: "m_02", memberCode: "M-000002", memberName: "Ananya Kulkarni" },
      { id: "sbk_demo2", slotId: "slt_demo1", name: "Personal training", startsAt: inDays(2, 18), endsAt: inDays(2, 19), memberId: "m_12", memberCode: "M-000012", memberName: "Tanvi Rao" },
    ],
    leave: [
      leave("lve_demo1", 3, 6, "Family wedding in Pune", "m_10", "M-000010", "Sneha Patel"),
      leave("lve_demo2", 1, 1, "School exam", "m_12", "M-000012", "Tanvi Rao"),
      leave("lve_demo3", -9, -7, "Fever", "m_09", "M-000009", "Arjun Bhat", { status: "approved", staffNote: "Get well soon.", decidedAt: inDays(-10, 11), version: 2 }),
    ],
    settings: { ...defaultSettings(), version: 0 },
    banners: [
      banner("ban_demo1", 0, { title: "Annual recital: costumes are ready", body: "Collect yours from the front desk this week.", animationRef: "sparkles", buttonLabel: "See the event", buttonTarget: "event:evt_demo1" }),
      banner("ban_demo2", 1, { title: "Bring a friend, dance for free", body: "One free trial class for every friend you bring.", background: "sunset", animationRef: "music" }),
    ],
    events: [
      event("evt_demo1", 12, 18, { title: "Annual recital", venue: "Town Hall auditorium", description: "Reach the green room by 5 pm in full costume.", background: "night", animationRef: "spotlight", goingCount: 18 }),
      event("evt_demo2", 5, 11, { title: "Hip-hop workshop", venue: "Studio B", description: "Three hours of foundation grooves. Bring water and a towel.", background: "ocean", goingCount: 9 }),
    ],
    uploadsReady: false,
  };
}

function read(): DemoContent {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoContent;
  } catch {
    // fall through to fresh sample data
  }
  return seed();
}
function change<T>(edit: (state: DemoContent) => T): T {
  const state = read();
  const result = edit(state);
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore quota errors in demo mode */ }
  return result;
}
const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

function upsert<T extends { id: string; version: number }>(list: T[], input: object, prefix: string, extra: object, existing?: { id: string }): T {
  const index = list.findIndex((item) => item.id === existing?.id);
  const current = list[index];
  if (current) return (list[index] = { ...current, ...input, version: current.version + 1 });
  const added = { ...extra, ...input, id: uid(prefix), version: 1 } as unknown as T;
  list.push(added);
  return added;
}

export const demoStudentApp = {
  async load() { return read(); },
  async saveSettings(settings: AppSettings, version: number) {
    return change((state) => (state.settings = { ...normalizeSettings(settings), version: version + 1 }));
  },
  async saveBanner(input: Partial<BannerInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.banners, input, "ban", {}, existing));
  },
  async deleteBanner(id: string): Promise<unknown> {
    return change((state) => { state.banners = state.banners.filter((b) => b.id !== id); });
  },
  async saveEvent(input: Partial<EventInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.events, input, "evt", { goingCount: 0 }, existing));
  },
  async deleteEvent(id: string): Promise<unknown> {
    return change((state) => { state.events = state.events.filter((e) => e.id !== id); });
  },
  async replies(): Promise<EventReply[]> { return []; },
  // Names come from the demo students the page already has.
  async items(): Promise<{ items: AdminItem[]; students: StudentNames }> { return { items: read().items, students: {} }; },
  async saveItem(input: Partial<ItemInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.items, { ...input, updatedAt: new Date().toISOString() }, "itm", {}, existing));
  },
  async deleteItem(id: string): Promise<unknown> {
    return change((state) => { state.items = state.items.filter((i) => i.id !== id); });
  },
  async slots(): Promise<{ items: AdminSlot[]; students: StudentNames }> {
    const { slots, bookings } = read();
    return { items: slots.map((slot) => ({ ...slot, upcoming: bookings.filter((b) => b.slotId === slot.id).length })), students: {} };
  },
  async saveSlot(input: Partial<SlotInput>, existing?: { id: string; version: number }) {
    return change((state) => upsert(state.slots, input, "slt", { upcoming: 0 }, existing));
  },
  async deleteSlot(id: string): Promise<unknown> {
    if (read().bookings.some((b) => b.slotId === id)) throw new Error("Students have booked this slot. Pause it, or cancel their bookings first.");
    return change((state) => { state.slots = state.slots.filter((s) => s.id !== id); });
  },
  async bookings(): Promise<AdminBooking[]> { return read().bookings; },
  async cancelBooking(id: string): Promise<unknown> {
    return change((state) => { state.bookings = state.bookings.filter((b) => b.id !== id); });
  },
  async leave(): Promise<AdminLeave[]> { return read().leave; },
  async answerLeave(request: { id: string; version: number }, answer: { status: "approved" | "declined"; staffNote: string | null }): Promise<unknown> {
    return change((state) => upsert(state.leave, { ...answer, decidedAt: new Date().toISOString() }, "lve", {}, request));
  },
  async upload(): Promise<Uploaded> { throw new Error("Uploads need the live app. Paste a link in demo mode."); },
};
