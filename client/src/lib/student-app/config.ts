/**
 * What an admin can control in the student app: home sections and cards, the
 * side menu, colours, motion, quick links, banner looks and animations.
 *
 * Shared by the API (to validate), the App designer page (to edit) and the
 * student app itself (to draw), so all three always agree. No framework or
 * server imports in here: the app bundle includes this file.
 */

/** In the order a new academy starts with. `start` marks the ones switched on at first, to keep the home screen short. */
export const SECTION_TYPES = [
  { type: "banners", label: "Banners", hint: "The sliding banners you publish", title: "", start: true },
  { type: "shortcuts", label: "Shortcuts", hint: "Round buttons for the first eight screens in the side menu", title: "", start: true },
  { type: "live", label: "Live classes", hint: "The next live classes the student is invited to", title: "Live classes", start: true },
  { type: "cards", label: "Summary cards", hint: "Plans, end date, balance and attendance at a glance", title: "", start: true },
  { type: "bookings", label: "Booked slots", hint: "Slots the student has booked", title: "My bookings", start: true },
  { type: "shoutouts", label: "Shout outs", hint: "Top students and praise you publish", title: "Shout outs", start: true },
  { type: "today", label: "Today's practice and diet", hint: "Today's part of the plans given to the student", title: "For today", start: true },
  { type: "plan", label: "Fee plan details", hint: "Each current plan with its fee, amount paid and balance", title: "My fee plan", start: true },
  { type: "next_classes", label: "Next classes", hint: "The student's upcoming classes", title: "Next classes", start: true },
  { type: "events", label: "Events", hint: "Workshops, competitions, recitals and shows", title: "Events", start: true },
  { type: "videos", label: "Videos", hint: "The newest videos", title: "Videos", start: false },
  { type: "courses", label: "Courses", hint: "The student's courses first, then the ones on sale", title: "Courses", start: true },
  { type: "announcements", label: "Announcements", hint: "Notices from the Announcements page", title: "Announcements", start: false },
  { type: "attendance", label: "Attendance calendar", hint: "This month, with the days attended", title: "Attendance", start: false },
  { type: "batches", label: "My batches", hint: "Weekly batch timings", title: "My batches", start: false },
  { type: "fees", label: "Amount to pay", hint: "One line with anything unpaid", title: "Fees", start: false },
  { type: "links", label: "Quick links", hint: "Buttons such as WhatsApp, Instagram or Call us", title: "Quick links", start: false },
] as const;

export type SectionType = (typeof SECTION_TYPES)[number]["type"];
export interface AppSection { type: SectionType; visible: boolean; title: string }

/** The coloured cards near the top of the home screen. */
export const CARD_TYPES = [
  { key: "plans", label: "Active plans", start: true },
  { key: "expiry", label: "Valid until", start: true },
  { key: "balance", label: "Balance to pay", start: true },
  { key: "attendance", label: "Attendance this month", start: true },
  { key: "next_class", label: "Next class", start: false },
  { key: "events", label: "Upcoming events", start: false },
] as const;
export type CardKey = (typeof CARD_TYPES)[number]["key"];
export interface AppCard { key: CardKey; visible: boolean; label: string }

export const THEMES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEMES)[number];
export const CARD_STYLES = ["colourful", "soft", "academy"] as const;
export const FONTS = ["clean", "stage", "friendly"] as const;
export const TEXT_SIZES = ["small", "normal", "large"] as const;
export interface AppLook {
  /** Colour mode for students who have not picked one themselves. */
  theme: ThemeChoice;
  cards: (typeof CARD_STYLES)[number];
  /** Lettering of headings and big numbers. */
  font: (typeof FONTS)[number];
  size: (typeof TEXT_SIZES)[number];
}

export const ENTRANCES = ["none", "fade", "rise", "slide", "pop"] as const;
export const SPEEDS = ["slow", "normal", "fast"] as const;
export interface AppMotion {
  /** How home sections appear. */
  entrance: (typeof ENTRANCES)[number];
  speed: (typeof SPEEDS)[number];
  /** Animation on the opening screen, or null. */
  opening: string | null;
  /** Seconds between banners; 0 means students swipe by hand. */
  bannerSeconds: number;
  /** Animation played when a student taps "I'm coming", or null. */
  celebrate: string | null;
}

export const LINK_ICONS = ["link", "whatsapp", "phone", "instagram", "youtube", "map", "mail"] as const;
export interface AppLink { label: string; icon: (typeof LINK_ICONS)[number]; url: string }

export const MENU_ICONS = [
  "home", "megaphone", "calendar", "trophy", "wallet", "attendance", "user", ...LINK_ICONS, "video", "music", "book", "image", "gift", "star",
  "award", "dumbbell", "food", "clock", "users", "chat", "leave", "bell", "live",
] as const;
export type MenuIcon = (typeof MENU_ICONS)[number];
/** One line in the side menu: an app screen, or a link the academy added. */
export interface AppMenuItem { target: string; label: string; icon: MenuIcon; visible: boolean }
export const MAX_MENU_ITEMS = 30;

/** Animations that ship inside the app, so they also play offline. */
export const ANIMATIONS = [
  { key: "confetti", label: "Confetti" },
  { key: "sparkles", label: "Sparkles" },
  { key: "music", label: "Music notes" },
  { key: "spotlight", label: "Spotlight" },
  { key: "pulse", label: "Rhythm pulse" },
  { key: "hearts", label: "Hearts" },
] as const;
const ANIMATION_KEYS: ReadonlySet<string> = new Set(ANIMATIONS.map((a) => a.key));

export const BACKGROUNDS = [
  { key: "brand", label: "Academy colour" },
  { key: "sunset", label: "Sunset" },
  { key: "ocean", label: "Ocean" },
  { key: "forest", label: "Forest" },
  { key: "night", label: "Night stage" },
  { key: "marigold", label: "Marigold" },
] as const;
export type BackgroundKey = (typeof BACKGROUNDS)[number]["key"];
export const BACKGROUND_KEYS = BACKGROUNDS.map((b) => b.key) as unknown as readonly [BackgroundKey, ...BackgroundKey[]];

/**
 * Screens a menu line or banner can open, in the order a new academy starts
 * with. Group chat starts hidden: its screens are ready, its messages are not.
 */
export const APP_SCREENS = [
  { key: "home", label: "Home", icon: "home", start: true },
  { key: "shoutouts", label: "Shout outs", icon: "award", start: true },
  { key: "practice", label: "Practice plan", icon: "dumbbell", start: true },
  { key: "diet", label: "Diet plan", icon: "food", start: true },
  { key: "slots", label: "Slot booking", icon: "clock", start: true },
  { key: "batch", label: "My batch", icon: "users", start: true },
  { key: "videos", label: "Videos", icon: "video", start: true },
  { key: "courses", label: "Courses", icon: "book", start: true },
  { key: "chat", label: "Group chat", icon: "chat", start: true },
  { key: "live", label: "Live classes", icon: "live", start: true },
  { key: "fees", label: "Payments", icon: "wallet", start: true },
  { key: "attendance", label: "Attendance", icon: "attendance", start: true },
  { key: "leave", label: "Leave", icon: "leave", start: true },
  { key: "classes", label: "Classes", icon: "calendar", start: true },
  { key: "events", label: "Events", icon: "trophy", start: true },
  { key: "notices", label: "Notifications", icon: "bell", start: true },
  { key: "profile", label: "Profile", icon: "user", start: true },
] as const;

export const MEDIA_KEY = /^media\/[A-Za-z0-9_-]{2,64}\/[a-f0-9]{32}\.(webp|jpg|png|lottie|json|mp4|webm)$/;
const LINK_URL = /^(https:\/\/[^\s"'<>\\]+|tel:\+?[0-9 ()-]{5,20}|mailto:[^\s"'<>\\]+@[^\s"'<>\\]+)$/i;

function isHttps(value: string): boolean {
  if (value.length > 600 || /[\s"'<>\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** A picture: an https link or an uploaded file's key. */
export function isImageRef(value: string): boolean {
  return MEDIA_KEY.test(value) ? /\.(webp|jpg|png)$/.test(value) : isHttps(value);
}

/** An animation: one of ours, an uploaded .lottie/.json file, or a lottie.host link. */
export function isAnimationRef(value: string): boolean {
  if (ANIMATION_KEYS.has(value)) return true;
  if (MEDIA_KEY.test(value)) return /\.(lottie|json)$/.test(value);
  return isHttps(value) && new URL(value).hostname === "lottie.host";
}

export function isBuiltInAnimation(value: string): boolean {
  return ANIMATION_KEYS.has(value);
}

/** Where a banner button leads: `screen:<key>`, `event:<id>` or a web, phone or mail link. */
export function isButtonTarget(value: string): boolean {
  if (value.startsWith("screen:")) return APP_SCREENS.some((s) => `screen:${s.key}` === value);
  if (value.startsWith("event:")) return /^event:[A-Za-z0-9_-]{2,64}$/.test(value);
  return value.length <= 600 && LINK_URL.test(value);
}

/** A web address: a video, or more about a line in a plan. */
export const isWebLink = isHttps;

/** A video file the academy uploaded, as opposed to a link to one elsewhere. */
export const isUploadedVideo = (value: string): boolean => MEDIA_KEY.test(value) && /\.(mp4|webm)$/.test(value);
export const isVideoRef = (value: string): boolean => isUploadedVideo(value) || isHttps(value);

export function isLinkUrl(value: string): boolean {
  return value.length <= 600 && LINK_URL.test(value);
}

// ---------- Payments, leave and chat rules ----------

export const CHAT_MEDIA = [
  { key: "text", label: "Messages" },
  { key: "links", label: "Links" },
  { key: "pictures", label: "Photos" },
  { key: "videos", label: "Videos" },
  { key: "files", label: "Documents" },
] as const;
export type ChatMedia = (typeof CHAT_MEDIA)[number]["key"];
/** Groups whose photo and video rule differs from the one for all groups. */
export type GroupMedia = Record<string, { pictures: boolean; videos: boolean }>;
export const ACADEMY_GROUP = "academy";
export const MAX_GROUP_RULES = 80;
export const GROUP_ID = /^[A-Za-z0-9_-]{2,64}$/;

export interface AppExtras {
  /** Shown on the Payments screen. With a UPI ID students can pay from any UPI app. */
  pay: { upiId: string | null; payee: string | null; note: string | null };
  /** What students may send. Staff may always send everything. */
  chat: { students: Record<ChatMedia, boolean>; groups: GroupMedia; academyGroup: boolean };
  /** A line above the leave form, such as how early to ask. */
  leave: { note: string | null };
}
export const UPI_ID = /^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9]{1,31}$/;
export const defaultExtras = (): AppExtras => ({
  pay: { upiId: null, payee: null, note: null },
  chat: { students: { text: true, links: true, pictures: false, videos: false, files: false }, groups: {}, academyGroup: true },
  leave: { note: null },
});

/**
 * What students may send in one group. The server must use this too when
 * messages are connected: hiding a button stops nobody.
 */
export function groupRules(chat: AppExtras["chat"], groupId: string): Record<ChatMedia, boolean> {
  return { ...chat.students, ...chat.groups[groupId] };
}

export function normalizeExtras(value: unknown): AppExtras {
  const raw = record(value);
  const start = defaultExtras();
  const pay = record(raw.pay);
  const chat = record(raw.chat);
  const students = record(chat.students);
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);
  const upiId = text(pay.upiId, 100);
  return {
    pay: { upiId: upiId && UPI_ID.test(upiId) ? upiId : null, payee: text(pay.payee, 60), note: text(pay.note, 300) },
    chat: {
      students: Object.fromEntries(CHAT_MEDIA.map(({ key }) => [key, typeof students[key] === "boolean" ? students[key] : start.chat.students[key]])) as Record<ChatMedia, boolean>,
      groups: Object.fromEntries(Object.entries(record(chat.groups)).filter(([id]) => GROUP_ID.test(id)).slice(0, MAX_GROUP_RULES)
        .map(([id, value]) => [id, { pictures: record(value).pictures === true, videos: record(value).videos === true }])),
      academyGroup: chat.academyGroup !== false,
    },
    leave: { note: text(record(raw.leave).note, 300) },
  };
}

export interface AppSettings { sections: AppSection[]; cards: AppCard[]; menu: AppMenuItem[]; look: AppLook; motion: AppMotion; links: AppLink[]; extras: AppExtras }

export const DEFAULT_MOTION: AppMotion = { entrance: "rise", speed: "normal", opening: "pulse", bannerSeconds: 6, celebrate: "confetti" };
export const DEFAULT_LOOK: AppLook = { theme: "system", cards: "colourful", font: "clean", size: "normal" };

const defaultCards = (): AppCard[] => CARD_TYPES.map(({ key, label, start }) => ({ key, label, visible: start }));
const defaultMenu = (): AppMenuItem[] => APP_SCREENS.map(({ key, label, icon, start }) => ({ target: `screen:${key}`, label, icon, visible: start }));

export function defaultSettings(): AppSettings {
  return {
    sections: SECTION_TYPES.map(({ type, title, start }) => ({ type, title, visible: start })),
    cards: defaultCards(),
    menu: defaultMenu(),
    look: { ...DEFAULT_LOOK },
    motion: { ...DEFAULT_MOTION },
    links: [],
    extras: defaultExtras(),
  };
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function normalizeCards(value: unknown): AppCard[] {
  if (!Array.isArray(value) || !value.length) return defaultCards();
  const cards: AppCard[] = [];
  for (const item of value) {
    const row = record(item);
    const known = CARD_TYPES.find((c) => c.key === row.key);
    if (!known || cards.some((c) => c.key === known.key)) continue;
    const label = typeof row.label === "string" ? row.label.trim().slice(0, 24) : "";
    cards.push({ key: known.key, visible: row.visible !== false, label: label || known.label });
  }
  for (const known of CARD_TYPES) if (!cards.some((c) => c.key === known.key)) cards.push({ key: known.key, visible: false, label: known.label });
  return cards;
}

/** Home can be moved and renamed but never hidden, so there is always a way back. */
function normalizeMenu(value: unknown): AppMenuItem[] {
  if (!Array.isArray(value) || !value.length) return defaultMenu();
  const menu: AppMenuItem[] = [];
  for (const item of value.slice(0, MAX_MENU_ITEMS)) {
    const row = record(item);
    const target = typeof row.target === "string" ? row.target : "";
    const screen = APP_SCREENS.find((s) => `screen:${s.key}` === target);
    if (screen ? menu.some((m) => m.target === target) : !isLinkUrl(target)) continue;
    const label = typeof row.label === "string" ? row.label.trim().slice(0, 24) : "";
    if (!label && !screen) continue;
    menu.push({
      target, label: label || screen!.label, visible: screen?.key === "home" || row.visible !== false,
      icon: MENU_ICONS.find((i) => i === row.icon) ?? screen?.icon ?? "link",
    });
  }
  for (const item of defaultMenu()) {
    if (menu.some((m) => m.target === item.target)) continue;
    if (item.target === "screen:home") menu.unshift(item);
    // These came later than most saved menus, and a course or live class nobody can find is no use, so they show until staff hide them.
    else menu.push({ ...item, visible: item.target === "screen:courses" || item.target === "screen:live" });
  }
  return menu;
}

/**
 * Makes any stored or received settings safe to draw. Unknown sections (from a
 * newer server) are dropped and missing ones are added hidden, so an old app
 * and a new server keep working together.
 */
export function normalizeSettings(value: unknown): AppSettings {
  const raw = record(value);
  if (!Array.isArray(raw.sections)) return defaultSettings();
  const seen = new Set<string>();
  const sections: AppSection[] = [];
  for (const item of raw.sections) {
    const row = record(item);
    const known = SECTION_TYPES.find((s) => s.type === row.type);
    if (!known || seen.has(known.type)) continue;
    seen.add(known.type);
    sections.push({
      type: known.type,
      visible: row.visible !== false,
      title: typeof row.title === "string" ? row.title.trim().slice(0, 40) : known.title,
    });
  }
  for (const known of SECTION_TYPES) {
    if (!seen.has(known.type)) sections.push({ type: known.type, visible: false, title: known.title });
  }
  const m = record(raw.motion);
  const animation = (v: unknown, fallback: string | null) =>
    v === null ? null : typeof v === "string" && isAnimationRef(v) ? v : fallback;
  const motion: AppMotion = {
    entrance: ENTRANCES.find((e) => e === m.entrance) ?? DEFAULT_MOTION.entrance,
    speed: SPEEDS.find((s) => s === m.speed) ?? DEFAULT_MOTION.speed,
    opening: animation(m.opening, DEFAULT_MOTION.opening),
    celebrate: animation(m.celebrate, DEFAULT_MOTION.celebrate),
    bannerSeconds: typeof m.bannerSeconds === "number" && Number.isInteger(m.bannerSeconds) && m.bannerSeconds >= 0 && m.bannerSeconds <= 30
      ? m.bannerSeconds : DEFAULT_MOTION.bannerSeconds,
  };
  const links = (Array.isArray(raw.links) ? raw.links : []).flatMap((item): AppLink[] => {
    const row = record(item);
    const label = typeof row.label === "string" ? row.label.trim().slice(0, 24) : "";
    if (!label || typeof row.url !== "string" || !isLinkUrl(row.url)) return [];
    return [{ label, url: row.url, icon: LINK_ICONS.find((i) => i === row.icon) ?? "link" }];
  }).slice(0, 8);
  const l = record(raw.look);
  const look: AppLook = {
    theme: THEMES.find((t) => t === l.theme) ?? DEFAULT_LOOK.theme,
    cards: CARD_STYLES.find((c) => c === l.cards) ?? DEFAULT_LOOK.cards,
    font: FONTS.find((f) => f === l.font) ?? DEFAULT_LOOK.font,
    size: TEXT_SIZES.find((t) => t === l.size) ?? DEFAULT_LOOK.size,
  };
  return { sections, cards: normalizeCards(raw.cards), menu: normalizeMenu(raw.menu), look, motion, links, extras: normalizeExtras(raw.extras) };
}

// ---------- What the app receives ----------

export interface AppBanner {
  id: string; title: string; body: string | null; imageRef: string | null; background: string; animationRef: string | null;
  buttonLabel: string | null; buttonTarget: string | null; startsAt: string; endsAt: string | null;
  /** Show the picture whole, without text over it: for posters that already carry their own words. */
  pictureOnly?: boolean;
}
export interface AppEvent {
  id: string; title: string; description: string | null; venue: string | null; imageRef: string | null; background: string;
  animationRef: string | null; startsAt: string; endsAt: string; repliesOpen: boolean; status: "published" | "cancelled";
}
/**
 * What staff publish besides banners and events. One shape for all of them:
 * who gets it (`targets`), when, and a small `kind`-specific part.
 */
export const ITEM_KINDS = ["shoutout", "practice", "diet", "video", "notification"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** One day of practice or one meal. `days` holds ISO weekdays (Monday is 1); empty means every day. */
export interface PlanSection { heading: string; days: number[]; items: { name: string; detail: string | null; link: string | null }[] }
export interface AppItem {
  id: string; kind: ItemKind; title: string; body: string | null; imageRef: string | null; background: string;
  /** A video's address, or where a notification leads (the same targets as a banner button). */
  link: string | null;
  startsAt: string; endsAt: string | null; updatedAt: string;
  /** Shout outs: who it is about, in order. `you` marks the signed-in student. */
  people?: { name: string; note: string | null; you: boolean }[];
  /** Shout outs: show places 1, 2, 3. */
  ranked?: boolean;
  /** Practice and diet plans. */
  sections?: PlanSection[];
  /** Videos: a heading to list them under. */
  group?: string | null;
}

export interface AppSlot {
  id: string; name: string; details: string | null; instructor: string | null; room: string | null;
  weekdays: number[]; startTime: string; endTime: string; slotMinutes: number; places: number;
  /** How many days ahead students can book, and until how many hours before they can cancel. */
  daysAhead: number; cancelHours: number;
  /** Upcoming bookings one student may hold at once. */
  maxActive: number;
  closedDays: string[];
}
export interface AppBooking {
  id: string; slotId: string; name: string; room: string | null; instructor: string | null; startsAt: string; endsAt: string;
  status: "booked" | "cancelled"; cancelHours: number; updatedAt: string;
}
export const LEAVE_STATUSES = ["pending", "approved", "declined", "cancelled"] as const;
export interface AppLeave {
  id: string; fromDate: string; toDate: string; reason: string; status: (typeof LEAVE_STATUSES)[number]; staffNote: string | null; decidedAt: string | null;
}

export interface AppLesson {
  id: string; section: string | null; title: string; notes: string | null;
  /** Anyone may watch it before buying. */
  preview: boolean;
  /** Changes when the video is replaced. */
  videoId: string; seconds: number; bytes: number;
}
export interface AppCourse {
  id: string; title: string; summary: string | null; imageRef: string | null; background: string; priceMinor: number; currency: string;
  /** How long a buyer can watch; null means for good. */
  accessDays: number | null;
  /** False for a hidden course the student already has. */
  onSale: boolean;
  createdAt: string; lessons: AppLesson[];
}
export interface AppMyCourses {
  owned: { courseId: string; endsAt: string | null }[];
  /** Lessons watched to the end. */
  done: string[];
  /** Courses with an open payment page. */
  waiting: string[];
}

/** A live class the student is invited to. */
export interface AppMeeting {
  id: string; title: string; details: string | null; format: "class" | "meeting" | "broadcast"; startsAt: string; endsAt: string; remindMinutes: number;
  status: "scheduled" | "live" | "cancelled"; createdAt: string; cancelledAt?: string | null; host: string | null;
}

export interface AppBrand { name: string; shortName: string; tagline: string; logoDataUrl: string | null; palette: string[] }
export interface AppContent {
  settings: AppSettings; banners: AppBanner[]; events: AppEvent[];
  announcements: { id: string; title: string; body: string; publishAt: string; expiresAt: string | null }[];
  items: AppItem[];
  slots: AppSlot[];
  courses: AppCourse[];
}
export interface AppPersonal {
  student: { id: string; code: string; firstName: string; lastName: string; phone: string | null; email: string | null; accessStatus: string };
  branch: { name: string; timeZone: string; currency: string };
  /** The amounts are missing in copies saved by older versions of the app. */
  enrolments: { id: string; plan: string; startDate: string; endDate: string; status: string; totalMinor?: number; paidMinor?: number; currency?: string }[];
  invoices: { id: string; number: string; status: string; issueDate: string; dueDate: string | null; totalMinor: number; dueMinor: number; currency: string; course?: boolean }[];
  batches: { id: string; name: string; style: string; color: string | null; level: string | null; weekdays: number[]; startTime: string; durationMinutes: number; room: string | null; instructor: string | null }[];
  classes: { id: string; name: string; startsAt: string; endsAt: string; status: string; room: string | null; mode: string; meetingUrl: string | null; instructor: string | null; booking: string | null; batchId?: string | null }[];
  /** Batch group chats the student is in. The academy group comes from the settings. */
  chats: { id: string; name: string }[];
  attendance: string[];
  replies: Record<string, boolean>;
  bookings: AppBooking[];
  leave: AppLeave[];
  /** The last payments, newest first. */
  payments: { id: string; amountMinor: number; currency: string; method: string; gatewayMethod: string | null; paidAt: string; refundedMinor: number }[];
  /** What the academy lets students do online; null when online payments are off. */
  online: { pay: boolean; autopay: boolean } | null;
  autopay: { status: string; url: string | null; amountMinor: number; currency: string; nextChargeAt: string | null; updatedAt: string } | null;
  courses: AppMyCourses;
  meetings: AppMeeting[];
}
/** Fills in what a copy saved by an older version of the app does not have. */
export const readContent = (value: AppContent): AppContent =>
  ({ ...value, settings: normalizeSettings(value.settings), items: value.items ?? [], slots: value.slots ?? [], courses: value.courses ?? [] });
export const readPersonal = (value: AppPersonal): AppPersonal => ({ ...value, bookings: value.bookings ?? [], leave: value.leave ?? [],
  payments: value.payments ?? [], online: value.online ?? null, autopay: value.autopay ?? null, courses: value.courses ?? { owned: [], done: [], waiting: [] }, meetings: value.meetings ?? [],
  chats: value.chats ?? (value.batches ?? []).map(({ id, name }) => ({ id, name })) });

export interface SyncPart<T> { hash: string; data: T }
export interface SyncResponse {
  serverTime: string;
  brand?: SyncPart<AppBrand>;
  content?: SyncPart<AppContent>;
  me?: SyncPart<AppPersonal>;
}
