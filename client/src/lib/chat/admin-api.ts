"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth/session-context";
import { useDanceApi } from "@/lib/dance/dance-api";
import { isDemoMode } from "@/lib/data/mode";
import { putFile, type ChatUpload } from "./files";
import type { ChatTicket } from "./types";

/** The staff portal's side of group chat. Demo mode keeps its groups in the browser. */
export interface ChatGroup { id: string; name: string; students: number | null; custom?: boolean }
export interface ChatStudent { id: string; memberCode: string; firstName: string; lastName: string; hasLogin: boolean }

export function useChatApi() {
  const { apiFetch } = useSession();
  const dance = useDanceApi();
  const demo = isDemoMode();

  return useMemo(() => {
    const path = (groupId: string) => `/api/v1/chat/groups/${encodeURIComponent(groupId)}`;
    const filePath = (ref: string) => `/api/v1/chat/files/${ref.replace(/^chat\//, "")}`;
    if (demo) {
      return {
        demo: true as const,
        async groups(): Promise<{ available: boolean; groups: ChatGroup[] }> {
          const batches = await dance.listBatches();
          return { available: true, groups: [{ id: "academy", name: "Whole academy", students: null }, ...batches.map((b) => ({ id: b.id, name: b.name, students: b.activeStudents }))] };
        },
        async students(groupId: string): Promise<ChatStudent[]> {
          return (await dance.getBatch(groupId)).students.filter((s) => !s.leftOn).map((s) => ({ ...s, hasLogin: true }));
        },
        create: async (): Promise<ChatGroup> => { throw new Error("Demo mode can't make groups."); },
        destroy: async () => undefined,
        add: (groupId: string, memberId: string) => dance.addStudent(groupId, memberId),
        remove: (groupId: string, memberId: string) => dance.removeStudent(groupId, memberId),
        ticket: async (): Promise<ChatTicket> => { throw new Error("Demo mode has no chat server."); },
        removeMessage: async () => undefined,
        upload: async (): Promise<ChatUpload> => { throw new Error("Files can't be sent in demo mode."); },
        fileLink: async () => "",
        fileBlob: async (): Promise<Blob> => new Blob(),
      };
    }
    return {
      demo: false as const,
      groups: async () => (await apiFetch<{ available: boolean; groups: ChatGroup[] }>("/api/v1/chat/groups", { fresh: true })).data,
      students: async (groupId: string) => (await apiFetch<{ items: ChatStudent[] }>(`${path(groupId)}/students`, { fresh: true })).data.items,
      create: async (name: string) => (await apiFetch<ChatGroup>("/api/v1/chat/groups", { method: "POST", body: { name } })).data,
      destroy: async (groupId: string) => { await apiFetch(`${path(groupId)}/remove`, { method: "POST", body: {} }); },
      add: async (groupId: string, memberId: string) => { await apiFetch(`${path(groupId)}/students`, { method: "POST", body: { memberId } }); },
      remove: async (groupId: string, memberId: string) => { await apiFetch(`${path(groupId)}/students/${encodeURIComponent(memberId)}/remove`, { method: "POST", body: {} }); },
      ticket: async (groupId: string) => (await apiFetch<ChatTicket>(`${path(groupId)}/ticket`, { method: "POST", body: {} })).data,
      removeMessage: async (groupId: string, seq: number) => { await apiFetch(`${path(groupId)}/messages/${seq}/remove`, { method: "POST", body: {} }); },
      async upload(groupId: string, file: Blob, onProgress?: (done: number) => void): Promise<ChatUpload> {
        const upload = (await apiFetch<ChatUpload>(`${path(groupId)}/files`, { method: "POST", body: { contentType: file.type, size: file.size } })).data;
        await putFile(upload.uploadUrl, upload.contentType, file, onProgress);
        return upload;
      },
      fileLink: async (ref: string) => (await apiFetch<{ url: string }>(`${filePath(ref)}?link=1`, { fresh: true })).data.url,
      async fileBlob(ref: string): Promise<Blob> {
        const response = await fetch(filePath(ref), { credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("The picture could not be loaded.");
        return response.blob();
      },
    };
  }, [apiFetch, dance, demo]);
}
export type ChatApi = ReturnType<typeof useChatApi>;
