"use client";

import { useMemo } from "react";
import { demoMeetings } from "@/demo/meetings";
import { useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";
import type { StudentNames } from "@/lib/student-app/admin-api";
import type { MeetingAccess, MeetingFormat, MeetingQuality, MeetingTicket, VideoOptions } from "./types";

/** Data access for the Live Classes page (server or demo mode). */
export interface MeetingInput {
  title: string; details: string | null; format: MeetingFormat; access: MeetingAccess; targets: string[];
  hostId: string | null; staffIds: string[]; quality: MeetingQuality; startsAt: string; endsAt: string; remindMinutes: number;
}
export interface AdminMeeting extends MeetingInput {
  id: string; hostId: string; hostName: string; seriesId: string | null; status: "scheduled" | "live" | "ended" | "cancelled";
  startedAt: string | null; endedAt: string | null; bytesUsed: number; version: number; attended?: number; joinCode?: string;
}
export interface MeetingReport extends AdminMeeting {
  attendance: { name: string; memberId: string | null; joinedAt: string; leftAt: string; seconds: number }[];
  missed: { id: string; name: string }[];
}
export interface MeetingList {
  items: AdminMeeting[]; students: StudentNames; nextCursor: string | null;
  /** Only with the upcoming list. */
  ready?: "ready" | "server" | "keys"; used?: { bytes: number; limit: number }; video?: VideoOptions & { version: number };
}
export interface StaffChoice { id: string; name: string; role: string }
type Row = { id: string; version: number };

export function useMeetingsApi() {
  const { apiFetch } = useSession();
  const demo = isDemoMode();
  return useMemo(() => {
    if (demo) return demoMeetings;
    const read = async <T,>(path: string) => (await apiFetch<T>(`/api/v1/meetings${path}`, { fresh: true })).data;
    const write = async <T,>(method: string, path: string, body: unknown = {}, version?: number, idempotencyKey?: string) =>
      (await apiFetch<T>(`/api/v1/meetings${path}`, { method, body, ifMatch: version, idempotencyKey })).data;
    return {
      demo: false,
      list: (view: "upcoming" | "past", cursor?: string | null) => read<MeetingList>(`?view=${view}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`),
      get: (id: string) => read<MeetingReport>(`/${id}`),
      people: async () => (await read<{ items: StaffChoice[] }>("/people")).items,
      create: (input: MeetingInput & { repeatWeeks: number; notify: boolean }) => write<Row>("POST", "", input, undefined, crypto.randomUUID()),
      save: (input: MeetingInput & { notify: boolean }, existing: Row) => write<Row>("PATCH", `/${existing.id}`, input, existing.version),
      cancel: (id: string, series: boolean) => write<{ cancelled: number }>("POST", `/${id}/cancel`, { series }),
      saveVideo: ({ version, ...options }: VideoOptions & { version: number }) => write<VideoOptions & { version: number }>("PUT", "/video", options, version),
      remind: (id: string) => write<{ devices: number }>("POST", `/${id}/remind`),
      invite: (id: string, memberIds: string[]) => write<{ added: number }>("POST", `/${id}/invites`, { memberIds }),
      ticket: (id: string) => write<MeetingTicket>("POST", `/${id}/ticket`),
      end: (id: string) => write<{ people: number }>("POST", `/${id}/end`),
    };
  }, [apiFetch, demo]);
}
export type MeetingsApi = ReturnType<typeof useMeetingsApi>;
