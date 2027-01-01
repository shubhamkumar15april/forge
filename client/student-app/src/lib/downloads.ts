import { useSyncExternalStore } from "react";
import { linkReader, type Film } from "@/lib/courses/player";
import { OFFLINE_DAYS, type PieceLinks, type VideoInfo, type VideoTicket } from "@/lib/courses/shared";
import { fileSize } from "@/lib/media/plan";
import type { AppContent, AppLesson, AppPersonal } from "@/lib/student-app/config";
import { api, downloadPiece, isOffline } from "./api";
import { isPreview } from "./mode";
import { isNative } from "./native";
import { forgetKeys, lockKey, unlockKey, type LockedKey } from "./vault";

/**
 * Lessons saved for watching without internet.
 *
 * What is stored is what was uploaded: encrypted pieces, in the app's private
 * storage. There is no video file to find, and the key is locked separately
 * (vault.ts). A saved lesson goes when the course is no longer the student's,
 * when its video is replaced, and when they sign out.
 */
interface SavedLesson {
  lessonId: string; courseId: string; owner: string; info: VideoInfo; locked: LockedKey;
  /** Pieces stored so far. All of them: ready to watch. */
  have: number;
}
export interface DownloadState { status: "waiting" | "saving" | "paused" | "saved"; done: number; bytes: number; problem: string | null; /** Cut off by a lost connection: goes on by itself. */ cutOff?: boolean }

// ---------- Storage ----------

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("forge-courses", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("lessons", { keyPath: "lessonId" });
      request.result.createObjectStore("pieces");
    };
    request.onsuccess = () => {
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error ?? new Error("Storage is not available.")); };
  });
  return opening;
}
async function within<T>(mode: IDBTransactionMode, work: (lessons: IDBObjectStore, pieces: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(["lessons", "pieces"], mode);
  return new Promise<T>((resolve, reject) => {
    const request = work(tx.objectStore("lessons"), tx.objectStore("pieces"));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("Could not use storage."));
  });
}
const allLessons = () => within("readonly", (lessons) => lessons.getAll() as IDBRequest<SavedLesson[]>);
const readLesson = (id: string) => within("readonly", (lessons) => lessons.get(id) as IDBRequest<SavedLesson | undefined>);
/** Piece and count together, so a phone that dies in between never counts a piece it does not have. */
const keepPiece = (lesson: SavedLesson, index: number, data: ArrayBuffer) => within("readwrite", (lessons, pieces) => {
  pieces.put(data, `${lesson.info.videoId}/${index}`);
  return lessons.put(lesson);
});
const drop = (lesson: SavedLesson) => within("readwrite", (lessons, pieces) => {
  pieces.delete(IDBKeyRange.bound(`${lesson.info.videoId}/`, `${lesson.info.videoId}/\uffff`));
  return lessons.delete(lesson.lessonId);
});

// ---------- What the screens see ----------

let states: ReadonlyMap<string, DownloadState> = new Map();
const listeners = new Set<() => void>();
function show(lessonId: string, state: DownloadState | null) {
  const next = new Map(states);
  if (state) next.set(lessonId, state); else next.delete(lessonId);
  states = next;
  for (const listener of listeners) listener();
}
const sizeOf = (info: VideoInfo) => info.pieces.reduce((sum, [, bytes]) => sum + bytes, 0);
const stateOf = (lesson: SavedLesson): DownloadState => {
  const total = lesson.info.pieces.length;
  return { status: lesson.have >= total ? "saved" : "paused", done: lesson.have / total, bytes: sizeOf(lesson.info), problem: null };
};
let reading: Promise<void> | null = null;
const readAll = () => {
  if (isPreview()) return Promise.resolve();
  reading ??= allLessons().then((lessons) => { for (const lesson of lessons) if (!states.has(lesson.lessonId)) show(lesson.lessonId, stateOf(lesson)); }).catch(() => undefined);
  return reading;
};
export function useDownloads(): ReadonlyMap<string, DownloadState> {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    void readAll();
    return () => { listeners.delete(listener); };
  }, () => states);
}

/** A browser tab may lose its storage at any time, so only the installed app saves lessons. */
export const canSave = () => isNative || matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

// ---------- Saving ----------

interface Job { courseId: string; owner: string; lesson: AppLesson; stop: AbortController }
let queue: Job[] = [];
let working = false;

export async function saveLesson(courseId: string, owner: string, lesson: AppLesson): Promise<void> {
  if (isPreview() || queue.some((job) => job.lesson.id === lesson.id)) return;
  await readAll();
  if (states.get(lesson.id)?.status === "saved") return;
  queue.push({ courseId, owner, lesson, stop: new AbortController() });
  show(lesson.id, { status: "waiting", done: states.get(lesson.id)?.done ?? 0, bytes: lesson.bytes, problem: null });
  void work();
}

/** Stops saving, or deletes the saved lesson. */
export async function removeLesson(lessonId: string): Promise<void> {
  queue.find((job) => job.lesson.id === lessonId)?.stop.abort();
  queue = queue.filter((job) => job.lesson.id !== lessonId);
  const saved = await readLesson(lessonId).catch(() => undefined);
  if (saved) await drop(saved);
  show(lessonId, null);
}

/** One lesson at a time: two would only share the same connection. */
async function work() {
  if (working) return;
  working = true;
  const awake = await navigator.wakeLock?.request("screen").catch(() => null);
  try {
    for (let job = queue[0]; job; job = queue[0]) {
      const { id } = job.lesson;
      try {
        await saveOne(job);
      } catch (error) {
        if (!job.stop.signal.aborted) {
          const saved = await readLesson(id).catch(() => undefined);
          const full = error instanceof DOMException && error.name === "QuotaExceededError";
          const cutOff = !full && (isOffline(error) || error instanceof TypeError || !navigator.onLine);
          const problem = full ? "This phone is full. Make room and try again."
            : cutOff ? "No connection. It goes on when you're back online." : error instanceof Error ? error.message : "The lesson could not be saved.";
          show(id, { status: "paused", done: saved ? stateOf(saved).done : 0, bytes: job.lesson.bytes, problem, cutOff });
        }
      }
      queue = queue.filter((other) => other !== job);
    }
  } finally {
    working = false;
    void awake?.release().catch(() => undefined);
  }
}

async function saveOne({ courseId, owner, lesson, stop }: Job) {
  const { signal } = stop;
  let saved = await readLesson(lesson.id);
  if (saved && (saved.info.videoId !== lesson.videoId || saved.owner !== owner)) { await drop(saved); saved = undefined; }
  const left = lesson.bytes * (1 - (saved ? stateOf(saved).done : 0));
  const room = await navigator.storage?.estimate?.().catch(() => undefined);
  if (room?.quota && room.quota - (room.usage ?? 0) < left * 1.05) throw new Error(`Not enough room: this lesson needs ${fileSize(left)}.`);
  void navigator.storage?.persist?.().catch(() => undefined);

  const path = `/app/lessons/${encodeURIComponent(lesson.id)}/video`;
  const ticket = await api<VideoTicket>("GET", path);
  signal.throwIfAborted();
  if (!saved || saved.info.videoId !== ticket.videoId) {
    if (saved) await drop(saved);
    const { videoId, mime, init, seconds, pieces } = ticket;
    saved = { lessonId: lesson.id, courseId, owner, info: { videoId, mime, init, seconds, pieces }, locked: await lockKey(ticket.key), have: 0 };
  }
  const read = linkReader(ticket, (from) => api<PieceLinks>("GET", `${path}?from=${from}`), downloadPiece);
  show(lesson.id, { ...stateOf(saved), status: "saving" });
  for (let index = saved.have; index < saved.info.pieces.length; index++) {
    const data = await withRetry(() => read(index, signal), signal);
    if (data.byteLength !== saved.info.pieces[index]![1]) throw new Error("Part of the lesson did not arrive. Try again.");
    signal.throwIfAborted();
    saved = { ...saved, have: index + 1 };
    await keepPiece(saved, index, data);
    // Removed while this piece was being written.
    if (signal.aborted) { await drop(saved); return; }
    show(lesson.id, { ...stateOf(saved), ...(saved.have < saved.info.pieces.length ? { status: "saving" as const } : {}) });
  }
}

async function withRetry<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (signal.aborted || attempt >= 3 || !navigator.onLine) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
}

// ---------- Watching ----------

export async function savedFilm(lesson: AppLesson, owner: string): Promise<Film | null> {
  const saved = await readLesson(lesson.id).catch(() => undefined);
  if (!saved || saved.have < saved.info.pieces.length || saved.info.videoId !== lesson.videoId || saved.owner !== owner) return null;
  const { videoId } = saved.info;
  return {
    info: saved.info, key: await unlockKey(saved.locked),
    read: async (index) => {
      const data = await within("readonly", (_, pieces) => pieces.get(`${videoId}/${index}`) as IDBRequest<ArrayBuffer | undefined>);
      if (!data) throw new Error("Part of this saved lesson is missing. Remove it from this phone and save it again.");
      return data;
    },
  };
}

const CLOCK = "forge.student.clock";
const DAY = 86_400_000;

/** Why a saved lesson may not be watched without internet right now, or null when it may. */
export function offlineProblem(me: AppPersonal, courseId: string, syncedAt: number | null, now = Date.now()): string | null {
  const mine = me.courses.owned.find((c) => c.courseId === courseId);
  if (!mine || (mine.endsAt && Date.parse(mine.endsAt) <= now)) return "This course is no longer in your account.";
  let latest = syncedAt ?? 0;
  try {
    latest = Math.max(latest, Number(localStorage.getItem(CLOCK)) || 0);
    localStorage.setItem(CLOCK, String(Math.max(latest, now)));
  } catch { /* storage is off: the last update still counts */ }
  if (now < latest - DAY) return "This phone's date is wrong. Set it to automatic, or connect to the internet once.";
  if (!syncedAt || now - syncedAt > OFFLINE_DAYS * DAY) return `Connect to the internet once. Saved lessons need that every ${OFFLINE_DAYS} days.`;
  return null;
}
export const clockIsRight = () => { try { localStorage.removeItem(CLOCK); } catch { /* storage is off */ } };

// ---------- Keeping only what the student may keep ----------

/** After every update from the academy. Also goes on with lessons that were cut off. */
export async function tidyDownloads(content: AppContent, me: AppPersonal): Promise<void> {
  clockIsRight();
  const owned = new Set(me.courses.owned.map((c) => c.courseId));
  const lessons = new Map(content.courses.flatMap((c) => c.lessons.map((lesson) => [lesson.id, { lesson, courseId: c.id }] as const)));
  await readAll();
  for (const saved of await allLessons()) {
    const now = lessons.get(saved.lessonId);
    if (!now || !owned.has(now.courseId) || now.lesson.videoId !== saved.info.videoId || saved.owner !== me.student.id) await removeLesson(saved.lessonId);
    else if (states.get(saved.lessonId)?.cutOff) void saveLesson(now.courseId, me.student.id, now.lesson);
  }
}

/** Every saved lesson and its key, for signing out. */
export async function forgetDownloads(): Promise<void> {
  for (const job of queue) job.stop.abort();
  queue = [];
  states = new Map();
  for (const listener of listeners) listener();
  await forgetKeys().catch(() => undefined);
  await within("readwrite", (lessons, pieces) => { pieces.clear(); return lessons.clear(); });
  try { localStorage.removeItem(POSITIONS); } catch { /* storage is off */ }
}

// ---------- Where the student stopped ----------

const POSITIONS = "forge.student.lesson-positions";
const positions = (): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(POSITIONS) ?? "{}") as Record<string, number>; } catch { return {}; }
};
export const positionOf = (lessonId: string) => positions()[lessonId] ?? 0;
export function keepPosition(lessonId: string, seconds: number) {
  const all = positions();
  if (seconds > 5) all[lessonId] = Math.floor(seconds); else delete all[lessonId];
  try { localStorage.setItem(POSITIONS, JSON.stringify(all)); } catch { /* storage is off */ }
}
