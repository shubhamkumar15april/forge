import { useEffect, useState } from "react";
import { BellRing, Radio, Video } from "lucide-react";
import { MeetingRoom } from "@/components/meetings/room";
import { meetingSocketUrl } from "@/lib/meetings/engine";
import { EARLY_MINUTES, type MeetingTicket } from "@/lib/meetings/types";
import type { AppMeeting, AppPersonal } from "@/lib/student-app/config";
import { Empty, EmptyScreen } from "./components";
import { api } from "./lib/api";
import { dayName, time } from "./lib/dates";
import { isPreview } from "./lib/mode";
import { allowReminders, reminderState, type ReminderState } from "./lib/reminders";
import { problemText } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { sync } from "./lib/store";
import type { ScreenProps } from "./screens";

/** What the app knows of a class. One opened from a link may not be the student's own. */
type Shown = Pick<AppMeeting, "id" | "title" | "details" | "startsAt" | "endsAt" | "host"> & { status: string; invited?: boolean };
const opensAt = (m: Pick<Shown, "startsAt">) => Date.parse(m.startsAt) - EARLY_MINUTES * 60_000;
/** The host is there, or may come any minute. */
export const doorsOpen = (m: Shown, now: number) => m.status === "live" || (m.status === "scheduled" && opensAt(m) <= now && Date.parse(m.endsAt) > now);
export const nextMeetings = (me: AppPersonal, now: number) => me.meetings.filter((m) => m.status === "live" || Date.parse(m.endsAt) > now);
const whenText = (m: Shown, zone: string, now: number) => `${dayName(m.startsAt, zone, now)}, ${time(m.startsAt, zone)} to ${time(m.endsAt, zone)}`;

/** True while the student is in a class: then the phone's back button keeps it running. */
let attending = false;
export const isAttending = () => attending;

export function LiveList({ items, zone, now }: { items: AppMeeting[]; zone: string; now: number }) {
  return (
    <ul className="card">
      {items.map((m) => (
        <li key={m.id} className={`row${m.status === "cancelled" ? " off" : ""}`}>
          <span className="round-icon"><Video size={21} aria-hidden="true" /></span>
          <a className="row-main" href={hrefFor("live", m.id)}><b>{m.title}</b><small>{whenText(m, zone, now)}{m.host ? ` with ${m.host}` : ""}</small></a>
          {m.status === "cancelled" ? <span className="tag bad">Cancelled</span> : doorsOpen(m, now) ? <a className="chip" href={hrefFor("live", m.id)}>Join</a> : null}
        </li>
      ))}
    </ul>
  );
}

export function LiveClasses({ me, now }: ScreenProps) {
  const items = nextMeetings(me, now);
  if (!items.length) return <EmptyScreen icon={Video} title="No live classes planned">When the academy invites you to a class or meeting by video, you join it here.</EmptyScreen>;
  return <><ReminderHint me={me} /><LiveList items={items} zone={me.branch.timeZone} now={now} /></>;
}

/** Android asks once before an app may ring. */
function ReminderHint({ me }: { me: AppPersonal }) {
  const [state, setState] = useState<ReminderState>("none");
  useEffect(() => { void reminderState().then(setState, () => undefined); }, []);
  if (state === "blocked") return <p className="strip">To be reminded of classes, allow notifications for this app in your phone&apos;s settings.</p>;
  if (state !== "off") return null;
  return <p className="strip"><BellRing size={18} aria-hidden="true" /><span>Get a reminder before each class.</span><button type="button" onClick={() => void allowReminders(me.meetings).then(setState, () => undefined)}>Turn on</button></p>;
}

/** On every page while a class is on. */
export function LiveStrip({ me, now }: { me: AppPersonal; now: number }) {
  const m = me.meetings.find((item) => item.status === "live");
  if (!m || Date.parse(m.endsAt) + 3 * 3_600_000 < now) return null;
  return <p className="strip" role="status"><Radio size={18} aria-hidden="true" /><span><b>{m.title}</b> is live now.</span><a className="chip" href={hrefFor("live", m.id)}>Join</a></p>;
}

export function LiveClass({ me, now, id }: ScreenProps & { id: string }) {
  const zone = me.branch.timeZone;
  const mine = me.meetings.find((m) => m.id === id);
  // Kept, because a class leaves the student's list when it ends, while they are still on this page.
  const [held, setHeld] = useState<Shown | null>(mine ?? null);
  const [entered, setEntered] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (mine && mine !== held) setHeld(mine);
  const known = Boolean(held);
  useEffect(() => {
    if (known || isPreview()) return;
    let active = true;
    void api<Shown>("GET", `/app/live/${encodeURIComponent(id)}`).then((found) => { if (active) setHeld(found); }, (error: unknown) => { if (active) setProblem(problemText(error)); });
    return () => { active = false; };
  }, [id, known]);
  const open = held ? doorsOpen(held, now) && !isPreview() : false;
  if (open && !entered) setEntered(true);
  useEffect(() => () => { attending = false; }, []);

  if (!held) return <Empty>{problem ?? (isPreview() ? "This class is no longer listed." : "Opening the class…")}</Empty>;
  if (entered) {
    return (
      <MeetingRoom title={held.title} when={`${whenText(held, zone, now)}${held.host ? ` with ${held.host}` : ""}`} host={false} url={meetingSocketUrl(__API_ORIGIN__ || location.origin)}
        ticket={() => api<MeetingTicket>("POST", `/app/live/${encodeURIComponent(id)}/ticket`, {})}
        onInside={(inside) => {
          // Coming out, the list may have changed.
          if (attending && !inside) void sync();
          attending = inside;
        }}
        onClose={() => { location.hash = hrefFor("live"); }} />
    );
  }
  const over = held.status === "ended" || Date.parse(held.endsAt) <= now;
  return (
    <>
      <h2 className="page-title">{held.title}</h2>
      <div className="card stack">
        <p><b>{whenText(held, zone, now)}</b></p>
        {held.host ? <p>With {held.host}</p> : null}
        {held.details ? <p className="prose">{held.details}</p> : null}
      </div>
      {held.status === "cancelled" ? <p className="alert bad" role="status">This class is cancelled.</p>
        : over ? <p className="alert" role="status">This class is over.</p>
          : <p className="alert">You can join here from {EARLY_MINUTES} minutes before the start.{held.invited === false ? " You are not on the guest list, so the host has to let you in." : ""}</p>}
      {held.status !== "cancelled" && !over ? <ReminderHint me={me} /> : null}
    </>
  );
}
