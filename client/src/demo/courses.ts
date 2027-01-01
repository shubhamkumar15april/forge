import type { AdminCoupon, AdminCourse, AdminLesson, CouponInput, CourseInput, CourseStudent, GiveInput, LessonInput } from "@/lib/courses/admin-api";
import { cleanCode, priceWith, type PieceLinks, type VideoTicket } from "@/lib/courses/shared";
import type { UploadApi } from "@/lib/courses/upload";
import type { Uploaded } from "@/lib/student-app/admin-api";

/** Browser-only courses for demo mode. */
const KEY = "forge.demo.courses.v1";
type DemoCourse = Omit<AdminCourse, "lessonCount" | "seconds" | "studentCount" | "soldMinor">;
interface DemoState { courses: DemoCourse[]; lessons: AdminLesson[]; coupons: AdminCoupon[]; students: (CourseStudent & { courseId: string })[] }

function seed(): DemoState {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
  const lesson = (id: string, courseId: string, section: string, title: string, minutes: number, preview = false): AdminLesson =>
    ({ id, courseId, section, title, notes: null, preview, videoId: `cv_${id}`, version: 1, seconds: minutes * 60, bytes: minutes * 38_000_000, hd: true });
  const student = (courseId: string, memberId: string, name: string, memberCode: string, patch: Partial<CourseStudent>) =>
    ({ courseId, memberId, name, memberCode, startsAt: day(-6), endsAt: null, source: "online" as const, amountMinor: 149900, currency: "INR", invoiceId: "demo", couponCode: null, lessonsDone: 0, ...patch });
  return {
    courses: [
      { id: "crs_demo1", title: "Kathak foundations", summary: "Footwork, hand gestures and your first tukda, taught slowly from the very first step.", imageRef: null, background: "night", priceMinor: 149900, currency: "INR", accessDays: null, status: "published", version: 1 },
      { id: "crs_demo2", title: "Hip-hop grooves at home", summary: "Ten-minute grooves you can practise in a small room.", imageRef: null, background: "ocean", priceMinor: 79900, currency: "INR", accessDays: 180, status: "published", version: 1 },
      { id: "crs_demo3", title: "Recital choreography", summary: null, imageRef: null, background: "sunset", priceMinor: 0, currency: "INR", accessDays: null, status: "draft", version: 1 },
    ],
    lessons: [
      lesson("les_d1", "crs_demo1", "Week 1: Footwork", "Standing and counting", 9, true), lesson("les_d2", "crs_demo1", "Week 1: Footwork", "Tatkar in four speeds", 14),
      lesson("les_d3", "crs_demo1", "Week 2: Hands and eyes", "Hastaks you will use every day", 12), lesson("les_d4", "crs_demo1", "Week 2: Hands and eyes", "Your first tukda", 18),
      lesson("les_d5", "crs_demo2", "Grooves", "Bounce and rock", 10, true), lesson("les_d6", "crs_demo2", "Grooves", "Two-step variations", 11),
    ],
    coupons: [
      { id: "cpn_demo1", code: "WELCOME20", courseId: null, percentOff: 20, amountOffMinor: null, startsAt: day(-20), endsAt: day(20), maxUses: 50, active: true, version: 1, uses: 7 },
      { id: "cpn_demo2", code: "KATHAK500", courseId: "crs_demo1", percentOff: null, amountOffMinor: 50000, startsAt: day(-40), endsAt: null, maxUses: null, active: false, version: 1, uses: 12 },
    ],
    students: [
      student("crs_demo1", "m_02", "Ananya Kulkarni", "M-000002", { lessonsDone: 3 }),
      student("crs_demo1", "m_12", "Tanvi Rao", "M-000012", { amountMinor: 119920, couponCode: "WELCOME20", lessonsDone: 1 }),
      student("crs_demo1", "m_09", "Arjun Bhat", "M-000009", { source: "free", amountMinor: 0, invoiceId: null }),
      student("crs_demo2", "m_10", "Sneha Patel", "M-000010", { source: "desk", amountMinor: 79900, endsAt: day(174), lessonsDone: 2 }),
    ],
  };
}

function read(): DemoState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch {
    // fall through to fresh sample data
  }
  return seed();
}
function change<T>(edit: (state: DemoState) => T): T {
  const state = read();
  const result = edit(state);
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore quota errors in demo mode */ }
  return result;
}
type Row = { id: string; version: number };
function upsert<T extends Row>(list: T[], input: object, prefix: string, extra: object, existing?: { id: string }): Row {
  const index = list.findIndex((item) => item.id === existing?.id);
  const current = list[index];
  if (current) return (list[index] = { ...current, ...input, version: current.version + 1 });
  const added = { ...extra, ...input, id: `${prefix}_${Math.random().toString(36).slice(2, 10)}`, version: 1 } as unknown as T;
  list.push(added);
  return added;
}
const withCounts = (state: DemoState, course: DemoCourse): AdminCourse => {
  const lessons = state.lessons.filter((l) => l.courseId === course.id);
  const students = state.students.filter((s) => s.courseId === course.id);
  return {
    ...course, lessonCount: lessons.length, seconds: lessons.reduce((sum, l) => sum + (l.seconds ?? 0), 0),
    studentCount: students.length, soldMinor: students.reduce((sum, s) => sum + (s.amountMinor ?? 0), 0),
  };
};
const sorted = <T extends { id: string }>(list: T[], ids: string[]) => list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
const noVideo = async (): Promise<never> => { throw new Error("Demo mode has no video storage. Use the live app to upload and watch lessons."); };
const demoVideo: UploadApi = { start: noVideo, links: noVideo, finish: noVideo, drop: async () => undefined };

export const demoCourses = {
  demo: true,
  async list(): Promise<{ items: AdminCourse[]; uploadsReady: boolean }> {
    const state = read();
    return { items: state.courses.map((course) => withCounts(state, course)), uploadsReady: false };
  },
  async get(id: string): Promise<AdminCourse & { lessons: AdminLesson[] }> {
    const state = read();
    const course = state.courses.find((c) => c.id === id);
    if (!course) throw new Error("Course not found.");
    return { ...withCounts(state, course), lessons: state.lessons.filter((l) => l.courseId === id) };
  },
  async save(input: Partial<CourseInput>, existing?: Row): Promise<Row> {
    return change((state) => {
      if (input.status === "published" && !state.lessons.some((l) => l.courseId === existing?.id && l.videoId)) throw new Error("Add at least one lesson with a video before you publish.");
      return upsert(state.courses, input, "crs", { currency: "INR" }, existing);
    });
  },
  async remove(id: string): Promise<unknown> {
    return change((state) => {
      if (state.students.some((s) => s.courseId === id)) throw new Error("Students have bought or been given this course. Hide it instead: nobody new sees it, and they keep it.");
      state.courses = state.courses.filter((c) => c.id !== id);
      state.lessons = state.lessons.filter((l) => l.courseId !== id);
    });
  },
  async order(ids: string[]): Promise<unknown> { return change((state) => { sorted(state.courses, ids); }); },
  async saveLesson(courseId: string, input: Partial<LessonInput>, existing?: Row): Promise<Row> {
    return change((state) => upsert(state.lessons, input, "les", { courseId, videoId: null, seconds: null, bytes: null, hd: null }, existing));
  },
  async removeLesson(id: string): Promise<unknown> { return change((state) => { state.lessons = state.lessons.filter((l) => l.id !== id); }); },
  async orderLessons(_courseId: string, ids: string[]): Promise<unknown> { return change((state) => { sorted(state.lessons, ids); }); },
  async coupons(): Promise<AdminCoupon[]> { return read().coupons; },
  async saveCoupon(input: Partial<CouponInput>, existing?: Row): Promise<Row> {
    return change((state) => upsert(state.coupons, { ...input, ...(input.code ? { code: cleanCode(input.code) } : {}) }, "cpn", { uses: 0 }, existing));
  },
  async removeCoupon(id: string): Promise<unknown> { return change((state) => { state.coupons = state.coupons.filter((c) => c.id !== id); }); },
  async students(courseId: string): Promise<CourseStudent[]> { return read().students.filter((s) => s.courseId === courseId); },
  async give(courseId: string, input: GiveInput & { name?: string }): Promise<{ amountMinor: number; invoiceNumber: string | null }> {
    return change((state) => {
      const course = state.courses.find((c) => c.id === courseId)!;
      if (state.students.some((s) => s.courseId === courseId && s.memberId === input.memberId)) throw new Error("This student already has the course.");
      const coupon = input.couponCode ? state.coupons.find((c) => c.code === cleanCode(input.couponCode!) && c.active) : null;
      if (coupon === undefined) throw new Error("This coupon code is not valid.");
      const amountMinor = input.how === "free" ? 0 : priceWith(course.priceMinor, coupon);
      state.students.unshift({
        courseId, memberId: input.memberId, name: input.name ?? "Student", memberCode: "", startsAt: new Date().toISOString(), endsAt: null,
        source: amountMinor ? "desk" : "free", amountMinor, currency: "INR", invoiceId: null, couponCode: coupon?.code ?? null, lessonsDone: 0,
      });
      return { amountMinor, invoiceNumber: amountMinor ? "INV-DEMO" : null };
    });
  },
  async take(courseId: string, memberId: string): Promise<unknown> {
    return change((state) => { state.students = state.students.filter((s) => !(s.courseId === courseId && s.memberId === memberId)); });
  },
  watch: (): Promise<VideoTicket> => noVideo(),
  watchMore: (): Promise<PieceLinks> => noVideo(),
  video: demoVideo,
  async upload(): Promise<Uploaded> { throw new Error("Uploads need the live app. Paste a link in demo mode."); },
};
