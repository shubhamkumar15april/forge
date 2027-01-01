"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, Link2, Pencil, Plus, UserPlus, Video, X } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Guests, MeetingForm, newMeeting, type MeetingDraft } from "@/components/meetings/meeting-form";
import { Recordings } from "@/components/meetings/recordings";
import { BranchVideoOptions } from "@/components/meetings/video-options";
import type { FieldContext } from "@/components/student-app/fields";
import { targetsText } from "@/components/student-app/targets-field";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDemoStore } from "@/demo/demo-store";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useDanceApi } from "@/lib/dance/dance-api";
import { useMeetingsApi, type AdminMeeting, type MeetingList, type MeetingReport, type StaffChoice } from "@/lib/meetings/admin-api";
import { EARLY_MINUTES, MEETING_FORMATS, MEETING_QUALITY, guestLink } from "@/lib/meetings/types";
import type { StudentNames } from "@/lib/student-app/admin-api";

type Part = "upcoming" | "past" | "recordings";
const PARTS: { key: Part; label: string }[] = [{ key: "upcoming", label: "Upcoming" }, { key: "past", label: "Past" }, { key: "recordings", label: "Recordings" }];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const gigabytes = (bytes: number) => (bytes / 1e9).toLocaleString("en-IN", { maximumFractionDigits: bytes < 10e9 ? 1 : 0 });

function when(meeting: AdminMeeting, zone: string) {
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  return `${new Date(meeting.startsAt).toLocaleDateString("en-IN", { timeZone: zone, weekday: "short", day: "numeric", month: "short" })}, ${time(meeting.startsAt)} to ${time(meeting.endsAt)}`;
}

export default function LivePage() {
  const api = useMeetingsApi();
  const dance = useDanceApi();
  const { user, authenticated, branchTimeZone } = useSession();
  const { state: demoState } = useDemoStore();
  const me = api.demo ? { role: demoState.activeRole } : user;
  const allowed = can(me, "live.host") || can(me, "live.manage");
  const manages = can(me, "live.manage");
  const zone = (api.demo ? demoState.branch.timeZone : branchTimeZone) || "Asia/Kolkata";

  const [part, setPart] = useState<Part>("upcoming");
  const [list, setList] = useState<MeetingList | null>(null);
  const [past, setPast] = useState<MeetingList | null>(null);
  const [names, setNames] = useState<StudentNames>({});
  const [people, setPeople] = useState<StaffChoice[]>([]);
  const [groups, setGroups] = useState<Pick<FieldContext, "batches" | "styles"> | null>(null);
  const [draft, setDraft] = useState<{ existing: AdminMeeting | null; initial: MeetingDraft } | null>(null);
  const [inviting, setInviting] = useState<{ id: string; targets: string[] } | null>(null);
  const [report, setReport] = useState<MeetingReport | null>(null);
  const [removal, setRemoval] = useState<{ meeting: AdminMeeting; series: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);

  const keep = useCallback((found: MeetingList) => setNames((held) => ({ ...held, ...found.students })), []);
  const load = useCallback(async () => { const found = await api.list("upcoming"); setList(found); keep(found); }, [api, keep]);
  useEffect(() => {
    if (!allowed || (!api.demo && !authenticated)) return;
    let active = true;
    void api.list("upcoming").then((found) => { if (active) { setList(found); keep(found); } }, (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the live classes."); });
    return () => { active = false; };
  }, [allowed, api, authenticated, keep]);
  // Students and classes change while this page is in the background, for example during a class in the next tab.
  useEffect(() => {
    if (!allowed) return;
    let last = Date.now();
    const back = () => { if (document.visibilityState === "visible" && Date.now() - last > 60_000) { last = Date.now(); void load().catch(() => {}); } };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [allowed, load]);

  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await task());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  /** Batches, styles and staff are only needed for the form and the invitations. */
  const choices = async () => {
    if (groups) return;
    const [batches, styles, staff] = await Promise.all([dance.listBatches(), dance.listStyles(), api.people()]);
    setGroups({ batches: batches.filter((b) => b.status !== "archived"), styles: styles.filter((s) => s.active) });
    setPeople(staff);
  };
  const context: FieldContext = { zone, uploadsReady: false, upload: async () => { throw new Error("Not used here."); }, onError: setError, batches: groups?.batches ?? [], styles: groups?.styles ?? [] };
  const edit = (existing: AdminMeeting | null) => run(async () => {
    await choices();
    setInviting(null);
    setDraft({ existing, initial: existing ? { ...existing, repeatWeeks: 1, notify: true } : newMeeting(Date.now()) });
    return null;
  });
  const meetNow = () => {
    // Opened on the click itself, or the browser blocks it as a pop-up.
    const tab = api.demo ? null : window.open("about:blank");
    void run(async () => {
      try {
        const startsAt = new Date().toISOString();
        const { id } = await api.create({ ...newMeeting(Date.now()), title: `Live class, ${new Date().toLocaleTimeString("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" })}`, format: "meeting", access: "invited", targets: [], startsAt, endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(), remindMinutes: 0, notify: false });
        if (tab) tab.location.href = `/live/${id}`;
      } catch (problem) {
        tab?.close();
        throw problem;
      }
      await load();
      return tab ? "Your class is open in a new tab. Use Share link there to send it to anyone." : "The class was started. Open it with Join.";
    });
  };
  const copy = (meeting: AdminMeeting) => run(async () => {
    await navigator.clipboard.writeText(guestLink(location.origin, meeting.id, meeting.joinCode ?? ""));
    return meeting.access === "everyone" ? "Link copied. Students of this branch who open it walk straight in. Others type their name and wait until you admit them." : "Link copied. Invited students walk in. Anyone else types their name and waits until you admit them.";
  });

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Live Classes" />
        <Card><p className="text-sm text-[var(--color-text-secondary)]">Ask a Super admin for access to live classes.</p></Card>
      </div>
    );
  }
  const guests = (meeting: AdminMeeting) => (meeting.access === "everyone" ? "Every student" : meeting.targets.length ? targetsText(meeting.targets, context, names) : "Nobody invited yet");
  const onStudent = (id: string, name: string) => setNames((held) => ({ ...held, [id]: name }));

  const row = (meeting: AdminMeeting) => {
    const running = meeting.status === "live";
    const soon = Date.parse(meeting.startsAt) - now <= EARLY_MINUTES * 60_000;
    return (
      <li key={meeting.id} className="space-y-3 py-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-56 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{meeting.title}{running ? <StatusBadge tone="active" label="Live now" /> : null}{meeting.seriesId ? <span className="text-xs font-normal text-[var(--color-text-secondary)]">Every week</span> : null}</p>
            <p className="text-sm">{when(meeting, zone)}</p>
            <p className="text-xs text-[var(--color-text-secondary)]">{MEETING_FORMATS.find((f) => f.key === meeting.format)?.label} with {meeting.hostName} · {guests(meeting)}</p>
          </div>
          <Button asChild variant={running || soon ? "primary" : "secondary"}><a href={`/live/${meeting.id}`} target="_blank" rel="noreferrer"><Video className="size-4" aria-hidden="true" />{running ? "Join" : "Start"}</a></Button>
          <div className="flex flex-wrap items-center">
            <Button type="button" size="sm" variant="ghost" title="Copy the link to share" aria-label={`Copy the link of ${meeting.title}`} onClick={() => void copy(meeting)}><Link2 className="size-4" aria-hidden="true" /></Button>
            {manages ? (
              <>
                {meeting.access === "invited" ? <Button type="button" size="sm" variant="ghost" title="Invite more" aria-label={`Invite more to ${meeting.title}`} aria-expanded={inviting?.id === meeting.id} disabled={busy} onClick={() => void run(async () => { await choices(); setInviting(inviting?.id === meeting.id ? null : { id: meeting.id, targets: meeting.targets }); return null; })}><UserPlus className="size-4" aria-hidden="true" /></Button> : null}
                <Button type="button" size="sm" variant="ghost" title="Remind students now" aria-label={`Remind students of ${meeting.title}`} disabled={busy} onClick={() => void run(async () => { const { devices } = await api.remind(meeting.id); return devices ? `Reminder sent to ${plural(devices, "phone or browser")}. Everyone else sees it in the app.` : "The reminder is in the students' app. None of them has turned on pop-up alerts yet."; })}><BellRing className="size-4" aria-hidden="true" /></Button>
                <Button type="button" size="sm" variant="ghost" title="Edit" aria-label={`Edit ${meeting.title}`} disabled={busy} onClick={() => void edit(meeting)}><Pencil className="size-4" aria-hidden="true" /></Button>
                {running ? null : <Button type="button" size="sm" variant="ghost" title="Cancel this class" aria-label={`Cancel ${meeting.title}`} disabled={busy} onClick={() => setRemoval({ meeting, series: false })}><X className="size-4" aria-hidden="true" /></Button>}
              </>
            ) : null}
          </div>
        </div>
        {inviting?.id === meeting.id ? (
          <div className="grid gap-3 rounded-lg border border-[var(--color-border)] p-4 sm:grid-cols-2">
            <Guests id={`invite-${meeting.id}`} value={inviting.targets} onChange={(targets) => setInviting({ ...inviting, targets })} context={context} students={names} onStudent={onStudent} />
            <div className="flex gap-2 sm:col-span-2">
              <Button type="button" loading={busy} disabled={!inviting.targets.length} onClick={() => void run(async () => { await api.save({ ...meeting, targets: inviting.targets, notify: true }, meeting); setInviting(null); await load(); return "Invitations sent."; })}>Send invitations</Button>
              <Button type="button" variant="ghost" onClick={() => setInviting(null)}>Close</Button>
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Live Classes" subtitle="Teach and meet students by video"
        actions={manages && part === "upcoming" && !draft ? (
          <>
            <Button type="button" variant="secondary" loading={busy} onClick={meetNow}><Video className="size-4" aria-hidden="true" />Meet now</Button>
            <Button type="button" disabled={busy} onClick={() => void edit(null)}><Plus className="size-4" aria-hidden="true" />Schedule</Button>
          </>
        ) : undefined} />
      {error ? <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]">{notice}</p> : null}
      {list?.ready && list.ready !== "ready" ? (
        <p role="status" className="rounded-lg bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
          {list.ready === "keys" ? "Video is not switched on yet. Add the Cloudflare Realtime keys to the server as described in docs/LIVE_CLASSES.md. You can already schedule and invite." : "Live rooms run on the Cloudflare server only. You can schedule and invite here, but not start a class."}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Part of the page">
        {PARTS.filter((p) => p.key !== "recordings" || can(me, "live.record")).map((p) => (
          <Button key={p.key} type="button" size="sm" allowOffline variant={part === p.key ? "primary" : "secondary"} aria-pressed={part === p.key} onClick={() => {
            setPart(p.key);
            setDraft(null);
            setReport(null);
            if (p.key === "past") void run(async () => { const found = await api.list("past"); setPast(found); keep(found); return null; });
          }}>{p.label}</Button>
        ))}
      </div>

      {part === "recordings" ? <Recordings zone={zone} onError={setError} /> : part === "past" ? (
        report ? (
          <Report report={report} zone={zone} onClose={() => setReport(null)} />
        ) : !past ? (
          error ? <Card><p className="text-sm text-[var(--color-text-secondary)]">Nothing to show.</p></Card> : <Card><SkeletonRows label="Loading past classes" rows={3} /></Card>
        ) : !past.items.length ? <Card><p className="text-sm text-[var(--color-text-secondary)]">Classes you have held are listed here with who came.</p></Card> : (
          <Card>
            <ul className="divide-y divide-[var(--color-border)]">
              {past.items.map((meeting) => (
                <li key={meeting.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="min-w-56 flex-1">
                    <p className="text-sm font-semibold">{meeting.title}</p>
                    <p className="text-xs text-[var(--color-text-secondary)]">{when(meeting, zone)} · {meeting.hostName}{meeting.status === "cancelled" ? "" : ` · ${plural(meeting.attended ?? 0, "student")} came · ${gigabytes(meeting.bytesUsed)} GB`}</p>
                  </div>
                  {meeting.status === "cancelled" ? <StatusBadge tone="neutral" label="Cancelled" /> : <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { setReport(await api.get(meeting.id)); return null; })}>Who came</Button>}
                </li>
              ))}
            </ul>
            {past.nextCursor ? <Button type="button" variant="secondary" className="mt-3" loading={busy} onClick={() => void run(async () => { const more = await api.list("past", past.nextCursor); keep(more); setPast({ ...more, items: [...past.items, ...more.items] }); return null; })}>Show older</Button> : null}
          </Card>
        )
      ) : draft ? (
        <MeetingForm key={draft.existing?.id ?? "new"} existing={draft.existing} initial={draft.initial} people={people} me={user?.id ?? null} context={context} students={names} onStudent={onStudent} busy={busy} saver={list?.video?.saver ?? true} onCancel={() => setDraft(null)}
          onSave={(input) => void run(async () => {
            const { repeatWeeks, ...rest } = input;
            if (draft.existing) await api.save(rest, draft.existing); else await api.create({ ...rest, repeatWeeks });
            setDraft(null);
            await load();
            return draft.existing ? "Saved." : input.notify ? "Scheduled. The invitation is on its way." : "Scheduled.";
          })} />
      ) : (
        <>
          <Card>
            {!list ? (
              error ? <p className="text-sm text-[var(--color-text-secondary)]">Nothing to show.</p> : <SkeletonRows label="Loading live classes" rows={3} />
            ) : !list.items.length ? (
              <><CardTitle>No live classes planned</CardTitle><p className="mt-1 text-sm text-[var(--color-text-secondary)]">{manages ? "Schedule one and choose who is invited, or press Meet now to start right away." : "Classes you host or help with are listed here."}</p></>
            ) : <ul className="divide-y divide-[var(--color-border)]">{list.items.map(row)}</ul>}
          </Card>
          {list?.used ? <Usage {...list.used} saver={list.video?.saver ?? true} /> : null}
          {list?.video && manages ? <BranchVideoOptions key={list.video.version} saved={list.video} busy={busy} onSave={(options) => void run(async () => { await api.saveVideo({ ...options, version: list.video!.version }); await load(); return "Saved. New classes start this way."; })} /> : null}
        </>
      )}
      <ConfirmDialog open={Boolean(removal)} onOpenChange={(open) => { if (!open) setRemoval(null); }} title="Cancel live class" description={removal ? `${removal.meeting.title}, ${when(removal.meeting, zone)}` : ""} confirmLabel="Cancel the class"
        consequence="Invited students are told that it is cancelled."
        onConfirm={() => run(async () => { const { meeting, series } = removal!; setRemoval(null); const { cancelled } = await api.cancel(meeting.id, series); await load(); return cancelled === 1 ? "The class was cancelled." : `${cancelled} classes were cancelled.`; })}>
        {removal?.meeting.seriesId ? <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={removal.series} onChange={(e) => setRemoval({ ...removal, series: e.target.checked })} />Also cancel the later classes of this weekly series</label> : null}
      </ConfirmDialog>
    </div>
  );
}

function Usage({ bytes, limit, saver }: { bytes: number; limit: number; saver: boolean }) {
  const standard = MEETING_QUALITY.find((q) => q.key === "standard")!;
  const share = Math.min(100, (bytes / limit) * 100);
  return (
    <Card>
      <div className="flex flex-wrap justify-between gap-2 text-sm"><b>Free video this month</b><span className="tabular-nums">{gigabytes(bytes)} of {gigabytes(limit)} GB</span></div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--color-border)]" role="meter" aria-label="Free video used this month" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)}><div className="h-full rounded-full bg-[var(--color-accent)]" style={{ width: `${share}%` }} /></div>
      <p className="mt-2 text-xs text-[var(--color-text-secondary)]">All branches together. About {Math.max(0, Math.round((limit - bytes) / ((saver ? standard.saverGb : standard.gb) * 1e9))).toLocaleString("en-IN")} student hours are left at standard quality. One to one calls that connect directly use none of it. New classes stop at the limit, so Cloudflare never sends a bill.</p>
    </Card>
  );
}

function Report({ report, zone, onClose }: { report: MeetingReport; zone: string; onClose: () => void }) {
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><CardTitle>{report.title}</CardTitle><p className="text-xs text-[var(--color-text-secondary)]">{when(report, zone)}</p></div><Button type="button" size="sm" variant="secondary" onClick={onClose}>Back</Button></div>
      {report.attendance.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="text-xs text-[var(--color-text-secondary)]"><th scope="col" className="py-2 pr-4 font-semibold">Name</th><th scope="col" className="py-2 pr-4 font-semibold">Joined</th><th scope="col" className="py-2 pr-4 font-semibold">Left</th><th scope="col" className="py-2 font-semibold">Time in class</th></tr></thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {report.attendance.map((a) => <tr key={`${a.memberId}${a.name}${a.joinedAt}`}><td className="py-2 pr-4">{a.name}{a.memberId ? "" : " (staff)"}</td><td className="py-2 pr-4 tabular-nums">{time(a.joinedAt)}</td><td className="py-2 pr-4 tabular-nums">{time(a.leftAt)}</td><td className="py-2 tabular-nums">{plural(Math.max(1, Math.round(a.seconds / 60)), "minute")}</td></tr>)}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm">Nobody joined this class.</p>}
      {report.missed.length ? <p className="text-sm"><b>Invited but did not come:</b> {report.missed.map((m) => m.name).join(", ")}</p> : null}
    </Card>
  );
}
