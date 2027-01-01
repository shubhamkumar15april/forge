"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import { demoStudentApp } from "@/demo/student-app";
import type { AppBanner, AppEvent, AppItem, AppLeave, AppSettings, AppSlot, ItemKind, PlanSection } from "./config";

/** Data access for the App designer page (server or demo mode). */
export type Audience = "all" | "batch" | "style";
export type BannerInput = Omit<AppBanner, "id"> & { audience: Audience; audienceId: string | null; sortOrder: number; status: "draft" | "published" };
export type AdminBanner = BannerInput & { id: string; version: number };
export type EventInput = Omit<AppEvent, "id" | "status"> & { audience: Audience; audienceId: string | null; status: "draft" | "published" | "cancelled" };
export type AdminEvent = EventInput & { id: string; version: number; goingCount: number };
export interface AdminContent {
  settings: AppSettings & { version: number };
  banners: AdminBanner[];
  events: AdminEvent[];
  uploadsReady: boolean;
}
export interface ItemInput {
  kind: ItemKind; title: string; body: string | null; imageRef: string | null; background: string; link: string | null;
  data: { people?: { memberId: string; note: string | null }[]; ranked?: boolean; sections?: PlanSection[]; group?: string | null };
  targets: string[]; startsAt: string; endsAt: string | null; status: "draft" | "published";
}
export type AdminItem = ItemInput & { id: string; version: number; updatedAt: string };
/** Names of the students that `targets` and shout outs mention, by id. */
export type StudentNames = Record<string, string>;
export type SlotInput = Omit<AppSlot, "id"> & { targets: string[]; status: "active" | "paused" };
export type AdminSlot = SlotInput & { id: string; version: number; upcoming?: number };
export interface AdminBooking { id: string; slotId: string; name: string; startsAt: string; endsAt: string; memberId: string; memberCode: string; memberName: string }
export type AdminLeave = AppLeave & { version: number; createdAt: string; memberId: string; memberCode: string; memberName: string };

/** An item as students will see it: other students show with a first name and initial. */
export function previewItem(item: ItemInput & { id: string; updatedAt?: string }, students: StudentNames): AppItem {
  const { id, kind, title, body, imageRef, background, link, startsAt, endsAt, data } = item;
  const short = (memberId: string) => (students[memberId] ?? "Student").replace(/ \([^)]*\)$/, "").replace(/^(\S+)\s+(?:.*\s)?(\S)\S*$/, "$1 $2.");
  return {
    id, kind, title, body, imageRef, background, link, startsAt, endsAt, updatedAt: item.updatedAt ?? item.startsAt, ranked: data.ranked, sections: data.sections, group: data.group,
    people: data.people?.map((p) => ({ name: short(p.memberId), note: p.note, you: false })),
  };
}

export interface EventReply { memberId: string; memberCode: string; firstName: string; lastName: string; going: boolean; updatedAt: string }

export function useStudentAppApi() {
  const { apiFetch } = useSession();
  const demo = isDemoMode();
  return useMemo(() => {
    if (demo) return demoStudentApp;
    const write = async <T,>(method: string, path: string, body?: unknown, version?: number) =>
      (await apiFetch<T>(`/api/v1/app${path}`, { method, body, ifMatch: version })).data;
    return {
      load: async () => (await apiFetch<AdminContent>("/api/v1/app/content", { fresh: true })).data,
      saveSettings: (settings: AppSettings, version: number) => write<AppSettings & { version: number }>("PUT", "/settings", settings, version),
      saveBanner: (input: Partial<BannerInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminBanner>("PATCH", `/banners/${existing.id}`, input, existing.version) : write<AdminBanner>("POST", "/banners", input),
      deleteBanner: (id: string) => write<unknown>("DELETE", `/banners/${id}`),
      saveEvent: (input: Partial<EventInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminEvent>("PATCH", `/events/${existing.id}`, input, existing.version) : write<AdminEvent>("POST", "/events", input),
      deleteEvent: (id: string) => write<unknown>("DELETE", `/events/${id}`),
      replies: async (id: string) => (await apiFetch<{ items: EventReply[] }>(`/api/v1/app/events/${id}/replies`, { fresh: true })).data.items,
      items: async () => (await apiFetch<{ items: AdminItem[]; students: StudentNames }>("/api/v1/app/items", { fresh: true })).data,
      saveItem: (input: Partial<ItemInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminItem>("PATCH", `/items/${existing.id}`, input, existing.version) : write<AdminItem>("POST", "/items", input),
      deleteItem: (id: string) => write<unknown>("DELETE", `/items/${id}`),
      slots: async () => (await apiFetch<{ items: AdminSlot[]; students: StudentNames }>("/api/v1/app/slots", { fresh: true })).data,
      saveSlot: (input: Partial<SlotInput>, existing?: { id: string; version: number }) =>
        existing ? write<AdminSlot>("PATCH", `/slots/${existing.id}`, input, existing.version) : write<AdminSlot>("POST", "/slots", input),
      deleteSlot: (id: string) => write<unknown>("DELETE", `/slots/${id}`),
      bookings: async () => (await apiFetch<{ items: AdminBooking[] }>("/api/v1/app/bookings", { fresh: true })).data.items,
      cancelBooking: (id: string) => write<unknown>("POST", `/bookings/${id}/cancel`, {}),
      leave: async () => (await apiFetch<{ items: AdminLeave[] }>("/api/v1/app/leave", { fresh: true })).data.items,
      answerLeave: (request: { id: string; version: number }, answer: { status: "approved" | "declined"; staffNote: string | null }) =>
        write<unknown>("PATCH", `/leave/${request.id}`, answer, request.version),
      /** Sends a file straight to R2 and returns the reference to save. */
      async upload(file: Blob, options: UploadOptions = {}): Promise<Uploaded> {
        const ticket = await write<Uploaded & { uploadUrl: string; contentType: string }>("POST", "/media", { contentType: file.type, size: file.size });
        await put(ticket.uploadUrl, ticket.contentType, file, options);
        return { ref: ticket.ref, storage: ticket.storage };
      },
    };
  }, [apiFetch, demo]);
}
export type StudentAppApi = ReturnType<typeof useStudentAppApi>;

// ---------- Files ----------

export interface Uploaded { ref: string; storage?: { usedBytes: number; limitBytes: number } }
export interface UploadOptions { onProgress?: (done: number) => void; signal?: AbortSignal }

/** XMLHttpRequest because fetch cannot say how much of a large video has gone. */
export function put(url: string, contentType: string, file: Blob, { onProgress, signal }: UploadOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    const failed = () => reject(new Error("The file could not be uploaded. Check your connection, and the storage bucket's CORS rule in docs/STUDENT_APP.md."));
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.onabort = () => reject(new DOMException("Upload stopped.", "AbortError"));
    request.onloadend = () => signal?.removeEventListener("abort", stop);
    signal?.addEventListener("abort", stop, { once: true });
    request.send(file);
  });
}

/** Lottie files keep their bytes; only the type is made explicit, because browsers do not know .lottie. */
export async function readAnimation(file: File): Promise<Blob> {
  if (file.size > 500_000) throw new Error("Keep the animation under 500 KB.");
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) return new Blob([file], { type: "application/zip" });
  try {
    const data = JSON.parse(await file.text()) as { layers?: unknown };
    if (Array.isArray(data.layers)) return new Blob([file], { type: "application/json" });
  } catch {
    // Not JSON: fall through to the message below.
  }
  throw new Error("Choose a .lottie or Lottie .json file.");
}
