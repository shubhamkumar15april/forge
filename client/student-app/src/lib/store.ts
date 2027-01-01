import { useSyncExternalStore } from "react";
import { readContent, readPersonal, type AppBrand, type AppContent, type AppPersonal, type SyncResponse, type ThemeChoice } from "@/lib/student-app/config";
import { pushState, turnPushOff, turnPushOn } from "@/lib/push-client";
import { api, ApiError, isElsewhere, isOffline, onElsewhere } from "./api";
import { db } from "./db";
import { forgetDownloads, tidyDownloads } from "./downloads";
import { clearFiles, syncFiles } from "./files";
import { isPreview } from "./mode";
import { saveSeenNotice, seenNotice } from "./notices";
import { APP_SCOPE, push } from "./push";
import { savedTheme, saveTheme } from "./theme";

/**
 * The app's data. It always draws from what is saved on the phone, then asks the
 * server for changes: one small request that returns only the parts that changed.
 */
export interface AppData {
  phase: "starting" | "signed-out" | "new-password" | "ready";
  brand: AppBrand | null;
  content: AppContent | null;
  me: AppPersonal | null;
  hashes: { brand?: string; content?: string; me?: string };
  syncedAt: number | null;
  syncing: boolean;
  online: boolean;
  /** The server no longer accepts this sign-in; saved data stays readable. */
  needsSignIn: boolean;
  /** "I'm coming" answers given offline, sent on the next connection. */
  pendingReplies: Record<string, boolean>;
  /** Lessons watched to the end, waiting to be sent. */
  pendingLessons: string[];
  notice: string | null;
  /** The student's own colour mode; null follows the academy's default. */
  theme: ThemeChoice | null;
  /** When the newest notification the student has opened arrived. */
  seenNotice: number;
}
type Saved = Pick<AppData, "brand" | "content" | "me" | "hashes" | "syncedAt" | "needsSignIn" | "pendingReplies" | "pendingLessons">;

/**
 * How new changes from the academy arrive without a refresh: the app asks when the
 * student comes back to it, and when they touch it. It never asks while it lies
 * unused, so an open app costs nothing until someone uses it.
 */
const RETURN_MS = 15_000;
const TOUCH_MS = 60_000;

let state: AppData = {
  phase: "starting", brand: null, content: null, me: null, hashes: {}, syncedAt: null, syncing: false,
  online: typeof navigator === "undefined" ? true : navigator.onLine, needsSignIn: false, pendingReplies: {}, pendingLessons: [], notice: null, theme: savedTheme(), seenNotice: seenNotice(),
};
const listeners = new Set<() => void>();

export function setState(patch: Partial<AppData>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
export const getState = () => state;
export function useApp(): AppData {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, getState);
}

export function chooseTheme(theme: ThemeChoice) {
  if (!isPreview()) saveTheme(theme);
  setState({ theme });
}

export function markNoticesSeen(at: number) {
  if (at <= state.seenNotice) return;
  if (!isPreview()) saveSeenNotice(at);
  setState({ seenNotice: at });
}

function save(): Promise<unknown> {
  const { brand, content, me, hashes, syncedAt, needsSignIn, pendingReplies, pendingLessons } = state;
  return db.set("state", "data", { brand, content, me, hashes, syncedAt, needsSignIn, pendingReplies, pendingLessons } satisfies Saved)
    .catch(() => undefined); // A full phone or private window: the app still works, just not offline.
}

export async function start(): Promise<void> {
  const saved = await db.get<Saved>("state", "data").catch(() => undefined);
  if (saved?.me && saved.content) {
    setState({ ...saved, pendingLessons: saved.pendingLessons ?? [], content: readContent(saved.content), me: readPersonal(saved.me), phase: "ready" });
    void sync();
  } else {
    setState({ phase: "signed-out", brand: saved?.brand ?? null });
  }
}

let current: Promise<void> | null = null;

export function sync({ manual = false } = {}): Promise<void> {
  current ??= run(manual).finally(() => { current = null; });
  return current;
}

/** Until when a payment made outside the app may still arrive. */
let paymentUntil = 0;
export const expectPayment = () => { paymentUntil = Date.now() + 30 * 60_000; };

/** Called when the app comes back to the front or gets a connection. */
export function syncIfStale() {
  if (state.phase !== "ready" || state.needsSignIn) return;
  if (Date.now() < paymentUntil) {
    paymentUntil = 0;
    // Razorpay tells the academy within seconds, so look now and once more shortly after.
    const before = state.hashes.me;
    void sync().then(() => { if (state.hashes.me === before) setTimeout(() => void sync(), 8_000); });
    return;
  }
  const waiting = Object.keys(state.pendingReplies).length > 0 || state.pendingLessons.length > 0;
  if (waiting || !state.syncedAt || Date.now() - state.syncedAt > RETURN_MS) void sync();
}

/** When the server was last asked, answered or not, so touches never pile up requests on a bad connection. */
let askedAt = 0;

/** Called on every touch and key press. */
export function syncOnUse() {
  if (state.phase === "ready" && state.online && !state.needsSignIn && Date.now() - askedAt > TOUCH_MS) void sync();
}

async function run(manual: boolean): Promise<void> {
  askedAt = Date.now();
  setState({ syncing: true, ...(manual ? { notice: null } : {}) });
  try {
    await sendReplies();
    await sendLessons();
    const { brand, content, me } = state.hashes;
    const have = [brand && `brand.${brand}`, content && `content.${content}`, me && `me.${me}`].filter(Boolean).join(",");
    const update = await api<SyncResponse>("GET", `/app/sync${have ? `?have=${have}` : ""}`);
    apply(update);
    await save();
    if (state.content && state.me) void tidyDownloads(state.content, state.me).catch(() => undefined);
    if (update.content && state.content) void syncFiles(state.content).catch(() => undefined);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (isElsewhere(error)) return; // Already signed out, below.
    if (isOffline(error)) {
      if (manual) setState({ notice: "You're offline. This is your last saved information." });
    } else if (error.status === 401) {
      setState({ needsSignIn: true });
      await save();
    } else if (error.code === "password-change-required") {
      setState({ phase: "new-password" });
    } else if (manual || state.phase !== "ready") {
      setState({ notice: error.message });
    }
    if (state.phase !== "ready" && error.code !== "password-change-required") throw error;
  } finally {
    setState({ syncing: false });
  }
}

export function apply(update: SyncResponse) {
  const hashes = { ...state.hashes };
  const patch: Partial<AppData> = {};
  if (update.brand) { hashes.brand = update.brand.hash; patch.brand = update.brand.data; }
  if (update.content) {
    hashes.content = update.content.hash;
    patch.content = readContent(update.content.data);
  }
  if (update.me) { hashes.me = update.me.hash; patch.me = readPersonal(update.me.data); }
  setState({ ...patch, hashes, syncedAt: Date.now(), needsSignIn: false });
}

// ---------- Event replies ----------

export function replyFor(eventId: string, data = state): boolean | undefined {
  return data.pendingReplies[eventId] ?? data.me?.replies[eventId];
}

/** Saves the answer on the phone at once, then sends it when there is a connection. */
export async function reply(eventId: string, going: boolean): Promise<void> {
  setState({ pendingReplies: { ...state.pendingReplies, [eventId]: going }, notice: null });
  await save();
  await sync();
}

async function sendReplies(): Promise<void> {
  for (const [eventId, going] of Object.entries(state.pendingReplies)) {
    try {
      await api("PUT", `/app/events/${encodeURIComponent(eventId)}/reply`, { going });
      if (state.me) setState({ me: { ...state.me, replies: { ...state.me.replies, [eventId]: going } } });
    } catch (error) {
      // Closed or removed events will never accept the answer; anything else is worth another try.
      if (!(error instanceof ApiError) || ![404, 409, 422].includes(error.status)) throw error;
      setState({ notice: error.message });
    }
    // The student may have changed their mind while this was being sent.
    if (state.pendingReplies[eventId] === going) {
      const rest = { ...state.pendingReplies };
      delete rest[eventId];
      setState({ pendingReplies: rest });
    }
  }
  await save();
}

// ---------- Lessons watched ----------

export const lessonDone = (id: string, data = state) => data.pendingLessons.includes(id) || Boolean(data.me?.courses.done.includes(id));

/** Marks a lesson as watched on the phone at once; the academy hears about it at the next connection. */
export async function finishLesson(id: string): Promise<void> {
  if (isPreview() || lessonDone(id)) return;
  setState({ pendingLessons: [...state.pendingLessons, id] });
  await save();
  if (state.online) await sync().catch(() => undefined);
}

async function sendLessons(): Promise<void> {
  const lessonIds = state.pendingLessons.slice(0, 100);
  if (!lessonIds.length) return;
  try {
    await api("PUT", "/app/lessons/done", { lessonIds });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 422) throw error;
  }
  setState({
    pendingLessons: state.pendingLessons.filter((id) => !lessonIds.includes(id)),
    ...(state.me ? { me: { ...state.me, courses: { ...state.me.courses, done: [...new Set([...state.me.courses.done, ...lessonIds])] } } } : {}),
  });
}

// ---------- Signing in and out ----------

/** Chat history is one student's own, so it goes when they sign out or someone else signs in. */
async function forgetChats(): Promise<void> {
  for (const key of await db.keys("state")) if (key.startsWith("chat:")) await db.delete("state", key);
}

export async function signIn(email: string, password: string): Promise<void> {
  const result = await api<{ mustChangePassword: boolean }>("POST", "/auth/login", { email, password, client: "app" });
  // Never mix two students on one phone.
  await forgetChats().catch(() => undefined);
  setState({ me: null, content: null, hashes: {}, pendingReplies: {}, pendingLessons: [], needsSignIn: false, syncedAt: null, notice: null });
  if (result.mustChangePassword) {
    setState({ phase: "new-password" });
    return;
  }
  await finishSignIn();
  // Signing in stops alerts on the student's other devices, so say again that this one wants them.
  void pushState(APP_SCOPE).then((alerts) => (alerts === "on" ? turnPushOn(APP_SCOPE, push) : alerts)).catch(() => undefined);
}

async function finishSignIn() {
  await sync();
  if (!state.me || !state.content) throw new ApiError(500, "error", state.notice ?? "Could not load your account. Try again.");
  setState({ phase: "ready", notice: null });
}

export async function choosePassword(email: string, currentPassword: string, newPassword: string): Promise<void> {
  await api("POST", "/auth/change-password", { currentPassword, newPassword });
  await signIn(email, newPassword);
}

/** A change the student chose to make. The server ends every sign-in, so sign this phone in again. */
export async function changePassword(email: string, currentPassword: string, newPassword: string): Promise<void> {
  await api("POST", "/auth/change-password", { currentPassword, newPassword });
  try {
    await api("POST", "/auth/login", { email, password: newPassword, client: "app" });
    setState({ needsSignIn: false });
  } catch {
    // The password is changed either way; the usual "sign in again" strip takes it from here.
    setState({ needsSignIn: true });
  }
  await save();
}

/** Forgets everything on this phone, even when the server cannot be told right now. */
export async function signOut(): Promise<void> {
  await turnPushOff(APP_SCOPE, push).catch(() => undefined);
  await api("POST", "/auth/logout").catch(() => undefined);
  await forgetEverything();
}

/** The student signed in on another device. This one hears of it on its next request, however long it was offline. */
onElsewhere(async (error) => {
  if (state.phase === "signed-out") return;
  await forgetEverything(error.message);
  // The server has already dropped this phone's alerts, and would refuse to be told.
  await turnPushOff(APP_SCOPE, { ...push, remove: async () => undefined }).catch(() => undefined);
});

/** Everything of the student's that is saved on this phone. Anything new the app keeps must be removed here. */
async function forgetEverything(notice: string | null = null): Promise<void> {
  setState({
    phase: "signed-out", me: null, content: null, hashes: {}, syncedAt: null, needsSignIn: false, pendingReplies: {}, pendingLessons: [], notice,
  });
  await save();
  await forgetChats().catch(() => undefined);
  await clearFiles().catch(() => undefined);
  await forgetDownloads().catch(() => undefined);
}

export async function askForDeletion(reason: string): Promise<void> {
  await api("POST", "/portal/member/deletion-request", { reason });
}
