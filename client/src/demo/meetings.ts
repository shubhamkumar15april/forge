import type { AdminMeeting, MeetingInput, MeetingList, MeetingReport, StaffChoice } from "@/lib/meetings/admin-api";
import { videoOptions, type MeetingTicket, type VideoOptions } from "@/lib/meetings/types";

/** Browser-only live classes for demo mode. */
const KEY = "forge.demo.meetings.v1";
const VIDEO_KEY = "forge.demo.live-video.v1";
const STAFF: StaffChoice[] = [{ id: "u_owner", name: "Asha Menon", role: "owner" }, { id: "u_meera", name: "Meera Nair", role: "trainer" }, { id: "u_desk", name: "Kiran Desk", role: "reception" }];
const NAMES: Record<string, string> = { m_02: "Ananya Kulkarni (M-000002)", m_09: "Arjun Bhat (M-000009)" };
const HOUR = 3_600_000;

function seed(): AdminMeeting[] {
  const at = (hours: number) => new Date(Math.ceil((Date.now() + hours * HOUR) / (30 * 60_000)) * 30 * 60_000).toISOString();
  const make = (id: string, title: string, hours: number, long: number, extra: Partial<AdminMeeting>): AdminMeeting => ({
    id, title, details: null, format: "class", access: "invited", targets: ["student:m_02", "student:m_09"], hostId: "u_meera", hostName: "Meera Nair", staffIds: [], quality: "standard",
    startsAt: at(hours), endsAt: at(hours + long), remindMinutes: 15, seriesId: null, status: "scheduled", startedAt: null, endedAt: null, bytesUsed: 0, version: 1, joinCode: "demo", ...extra,
  });
  return [
    make("mtg_demo1", "Kathak footwork, online", 3, 1, { details: "Keep a clear space of two metres and wear your ghungroo." }),
    make("mtg_demo2", "Recital briefing for everyone", 26, 1, { format: "broadcast", access: "everyone", targets: ["all"], hostId: "u_owner", hostName: "Asha Menon" }),
    make("mtg_demo3", "Progress talk with Ananya", 50, 0.5, { format: "meeting", targets: ["student:m_02"], remindMinutes: 60 }),
    make("mtg_demo4", "Hip-hop basics", -48, 1, { status: "ended", access: "everyone", targets: ["all"], startedAt: at(-48), endedAt: at(-47), bytesUsed: 9_400_000_000, attended: 14 }),
  ];
}
function read(): AdminMeeting[] {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return JSON.parse(saved) as AdminMeeting[];
  } catch { /* start again */ }
  return seed();
}
function change<T>(work: (list: AdminMeeting[]) => T): T {
  const list = read();
  const result = work(list);
  localStorage.setItem(KEY, JSON.stringify(list));
  return result;
}
const find = (list: AdminMeeting[], id: string) => {
  const found = list.find((m) => m.id === id);
  if (!found) throw new Error("Live class not found.");
  return found;
};
const hostName = (id: string) => STAFF.find((s) => s.id === id)?.name ?? "Academy";
const clean = (input: MeetingInput) => ({
  title: input.title, details: input.details, format: input.format, access: input.access, targets: input.access === "everyone" ? ["all"] : input.targets, hostId: input.hostId ?? "u_owner",
  hostName: hostName(input.hostId ?? "u_owner"), staffIds: input.staffIds, quality: input.quality, startsAt: input.startsAt, endsAt: input.endsAt, remindMinutes: input.remindMinutes,
});

function savedVideo(): VideoOptions & { version: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(VIDEO_KEY) ?? "null") as { version?: number } | null;
    return { ...videoOptions(saved), version: saved?.version ?? 0 };
  } catch {
    return { ...videoOptions(null), version: 0 };
  }
}

export const demoMeetings = {
  demo: true,
  async list(view: "upcoming" | "past", _cursor?: string | null): Promise<MeetingList> {
    void _cursor;
    const open = view === "upcoming";
    const items = read().filter((m) => ["scheduled", "live"].includes(m.status) === open).sort((a, b) => (open ? 1 : -1) * a.startsAt.localeCompare(b.startsAt));
    return { items, students: NAMES, nextCursor: null, ...(open ? { ready: "ready" as const, used: { bytes: 62_000_000_000, limit: 950_000_000_000 }, video: savedVideo() } : {}) };
  },
  async get(id: string): Promise<MeetingReport> {
    const meeting = find(read(), id);
    const joinedAt = meeting.startedAt ?? meeting.startsAt;
    const person = (name: string, memberId: string | null, minutes: number) => ({ name, memberId, joinedAt, leftAt: new Date(Date.parse(joinedAt) + minutes * 60_000).toISOString(), seconds: minutes * 60 });
    return { ...meeting, missed: [], attendance: meeting.status === "ended" ? [person(meeting.hostName, null, 58), person("Ananya Kulkarni", "m_02", 57), person("Arjun Bhat", "m_09", 41)] : [] };
  },
  people: async (): Promise<StaffChoice[]> => STAFF,
  async create(input: MeetingInput & { repeatWeeks: number; notify: boolean }): Promise<{ id: string; version: number }> {
    return change((list) => {
      const seriesId = input.repeatWeeks > 1 ? `mtg_${Math.random().toString(36).slice(2, 10)}` : null;
      const later = (iso: string, week: number) => new Date(Date.parse(iso) + week * 7 * 24 * HOUR).toISOString();
      const added = Array.from({ length: input.repeatWeeks }, (_, week): AdminMeeting => ({
        ...clean(input), startsAt: later(input.startsAt, week), endsAt: later(input.endsAt, week), id: `mtg_${Math.random().toString(36).slice(2, 10)}`, seriesId, status: "scheduled", startedAt: null, endedAt: null, bytesUsed: 0, version: 1, joinCode: "demo",
      }));
      list.push(...added);
      return added[0]!;
    });
  },
  async save(input: MeetingInput & { notify: boolean }, existing: { id: string; version: number }): Promise<{ id: string; version: number }> {
    return change((list) => { const meeting = find(list, existing.id); return Object.assign(meeting, clean(input), { version: meeting.version + 1 }); });
  },
  async cancel(id: string, series: boolean): Promise<{ cancelled: number }> {
    return change((list) => {
      const first = find(list, id);
      const all = list.filter((m) => m.status === "scheduled" && (m.id === id || (series && first.seriesId && m.seriesId === first.seriesId && m.startsAt >= first.startsAt)));
      for (const meeting of all) meeting.status = "cancelled";
      return { cancelled: all.length };
    });
  },
  async saveVideo(options: VideoOptions & { version: number }): Promise<VideoOptions & { version: number }> {
    localStorage.setItem(VIDEO_KEY, JSON.stringify({ ...options, version: options.version + 1 }));
    return savedVideo();
  },
  remind: async (): Promise<{ devices: number }> => ({ devices: 2 }),
  async invite(id: string, memberIds: string[]): Promise<{ added: number }> {
    return change((list) => { const meeting = find(list, id); meeting.targets.push(...memberIds.map((m) => `student:${m}`)); return { added: memberIds.length }; });
  },
  ticket: async (): Promise<MeetingTicket> => { throw Object.assign(new Error("Demo mode has no live video. Everything else on this page works."), { status: 409 }); },
  end: async (): Promise<{ people: number }> => ({ people: 0 }),
};
