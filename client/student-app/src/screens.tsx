import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Bell, Check, ChevronRight, Copy, LogOut, MapPin, MessagesSquare, Video, X } from "lucide-react";
import { paymentMethodLabel } from "@/lib/payments";
import { pushState, turnPushOff, turnPushOn, type PushState } from "@/lib/push-client";
import type { AppContent, AppPersonal, SectionType, ThemeChoice } from "@/lib/student-app/config";
import { Animation, Empty, EmptyScreen, Picture, Section, SPEED } from "./components";
import { AttendanceCalendar, Banners, BatchCard, Batches, Cards, ClassList, ClassRow, CurrentPlans, EventList, FeeSummary, isLive, Links, NoticeList, owed, PlanCard, Shortcuts } from "./blocks";
import { ICONS } from "./icons";
import { ago, dayKey, dayName, longDate, money, plainDate, time } from "./lib/dates";
import type { FeedItem } from "./lib/feed";
import { isPreview } from "./lib/mode";
import { isNative } from "./lib/native";
import { APP_SCOPE, push } from "./lib/push";
import { payInvoice, problemText, startAutopay, stopAutopay } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { TodayPlans, todayPlans, VideoGrid } from "./plans";
import { CourseList, homeCourses } from "./courses";
import { LiveList, nextMeetings } from "./live";
import { ShoutCard } from "./shoutouts";
import { Bookings, upcoming } from "./slots";
import { askForDeletion, changePassword, markNoticesSeen, reply, replyFor, signOut, type AppData } from "./lib/store";
import { saveStill, savedStill } from "./lib/theme";
import { ThemePicker } from "./menu";

export interface ScreenProps { data: AppData; me: AppPersonal; content: AppContent; now: number }

export function Home({ data, me, content, now }: ScreenProps) {
  const { settings, banners, events, announcements } = content;
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const shouts = content.items.filter((item) => item.kind === "shoutout");
  const videos = content.items.filter((item) => item.kind === "video");
  const more = (href: string, label: string) => <a className="more" href={href}>{label}</a>;
  const coming = nextMeetings(me, now).filter((m) => m.status !== "cancelled");
  // A null block has nothing to show, so its heading is left out too.
  const blocks: Record<SectionType, () => { body: ReactNode; action?: ReactNode } | null> = {
    banners: () => banners.some((b) => isLive(b, now)) ? { body: <Banners banners={banners} motion={settings.motion} now={now} /> } : null,
    shortcuts: () => ({ body: <Shortcuts menu={settings.menu} /> }),
    cards: () => settings.cards.some((c) => c.visible) ? { body: <Cards settings={settings} me={me} events={events} now={now} /> } : null,
    plan: () => ({ body: <CurrentPlans me={me} today={today} />, action: more(hrefFor("fees"), "All fees") }),
    next_classes: () => ({ body: <ClassList me={me} now={now} limit={3} />, action: more(hrefFor("classes"), "All classes") }),
    bookings: () => upcoming(me.bookings, now).length ? { body: <Bookings bookings={me.bookings} zone={zone} now={now} />, action: more(hrefFor("slots"), "Book more") } : null,
    shoutouts: () => shouts[0] ? { body: <a href={hrefFor("shoutouts")}><ShoutCard item={shouts[0]} zone={zone} /></a>, action: shouts.length > 1 ? more(hrefFor("shoutouts"), "See all") : undefined } : null,
    today: () => todayPlans(content, today).length ? { body: <TodayPlans content={content} today={today} /> } : null,
    videos: () => videos.length ? { body: <VideoGrid items={videos.slice(0, 2)} />, action: more(hrefFor("videos"), "All videos") } : null,
    events: () => events.some((e) => Date.parse(e.endsAt) > now)
      ? { body: <EventList events={events} me={me} now={now} replies={(id) => replyFor(id, data)} limit={3} />, action: more(hrefFor("events"), "All events") } : null,
    fees: () => ({ body: <FeeSummary me={me} today={today} /> }),
    courses: () => homeCourses(content, me).length ? { body: <CourseList courses={homeCourses(content, me).slice(0, 2)} me={me} data={data} />, action: more(hrefFor("courses"), "All courses") } : null,
    announcements: () => announcements.length ? { body: <NoticeList items={announcements} zone={zone} limit={2} />, action: more(hrefFor("notices"), "All") } : null,
    attendance: () => ({ body: <AttendanceCalendar days={me.attendance} today={today} /> }),
    batches: () => ({ body: <Batches me={me} today={today} /> }),
    live: () => coming.length ? { body: <LiveList items={coming.slice(0, 2)} zone={zone} now={now} />, action: more(hrefFor("live"), "All live classes") } : null,
    links: () => settings.links.length ? { body: <Links links={settings.links} /> } : null,
  };
  return (
    <>
      <div className="greeting"><h1>Hi, {me.student.firstName}</h1><p>{longDate(now, zone)}</p></div>
      {settings.sections.filter((s) => s.visible).map((s, index) => {
        const block = blocks[s.type]();
        return block ? <Section key={s.type} title={s.title} action={block.action} motion={settings.motion} index={index}>{block.body}</Section> : null;
      })}
    </>
  );
}

export function Classes({ me, now }: ScreenProps) {
  return <ClassList me={me} now={now} />;
}

/** Everything about the student's batches in one place. */
export function Batch({ me, content, now }: ScreenProps) {
  const zone = me.branch.timeZone;
  if (!me.batches.length) return <Batches me={me} today="" />;
  const has = (screen: string) => content.settings.menu.some((m) => m.visible && m.target === `screen:${screen}`);
  return me.batches.map((batch) => {
    const classes = me.classes.filter((c) => c.batchId === batch.id && Date.parse(c.endsAt) > now).slice(0, 4);
    return (
      <section key={batch.id} className="section stack">
        <BatchCard batch={batch} today={dayKey(now, zone)} />
        {has("chat") || has("videos") ? <div className="links">
          {has("chat") ? <a href={hrefFor("chat", batch.id)}><MessagesSquare size={20} aria-hidden="true" />Batch chat</a> : null}
          {has("videos") ? <a href={hrefFor("videos")}><Video size={20} aria-hidden="true" />Videos</a> : null}
        </div> : null}
        {classes.length ? <div className="card"><h3 className="day">Next classes</h3><ul>{classes.map((c) => <ClassRow key={c.id} item={c} zone={zone} day={dayName(c.startsAt, zone, now)} />)}</ul></div> : null}
      </section>
    );
  });
}

export function Events({ data, me, content, now }: ScreenProps) {
  return <EventList events={content.events} me={me} now={now} replies={(id) => replyFor(id, data)} />;
}

export function EventDetail({ data, me, content, now, id }: ScreenProps & { id: string }) {
  const [celebrating, setCelebrating] = useState(false);
  const event = content.events.find((e) => e.id === id);
  if (!event) return <Empty>This event is no longer listed.</Empty>;
  const zone = me.branch.timeZone;
  const answer = replyFor(id, data);
  const waiting = data.pendingReplies[id] !== undefined && !data.syncing;
  const open = event.status === "published" && event.repliesOpen && Date.parse(event.endsAt) > now;
  const sameDay = dayKey(event.startsAt, zone) === dayKey(event.endsAt, zone);
  const { celebrate, speed } = content.settings.motion;
  const answerWith = (going: boolean) => {
    if (going && celebrate) setCelebrating(true);
    void reply(id, going);
  };
  return (
    <>
      <h2 className="page-title">{event.title}</h2>
      <div className={`banner event-hero bg-${event.background}${event.imageRef ? " with-picture" : ""}`}>
        {event.imageRef ? <Picture source={event.imageRef} className="banner-picture" /> : null}
        {event.animationRef ? <Animation name={event.animationRef} speed={SPEED[speed]} className="banner-animation" /> : null}
        <div className="banner-text"><h3>{dayName(event.startsAt, zone, now)}</h3>
          <p>{time(event.startsAt, zone)} to {sameDay ? time(event.endsAt, zone) : `${dayName(event.endsAt, zone, now)}, ${time(event.endsAt, zone)}`}</p></div>
      </div>
      {event.status === "cancelled" ? <p className="alert bad" role="status">This event is cancelled.</p> : null}
      {event.venue ? <p className="venue"><MapPin size={18} aria-hidden="true" />{event.venue}</p> : null}
      {event.description ? <p className="prose">{event.description}</p> : null}
      {open ? (
        <div className="card answer">
          <p><b>Are you coming?</b></p>
          <div className="answer-buttons">
            <button type="button" className={answer === true ? "button on" : "button quiet"} aria-pressed={answer === true} onClick={() => answerWith(true)}><Check size={18} aria-hidden="true" />I&apos;m coming</button>
            <button type="button" className={answer === false ? "button on" : "button quiet"} aria-pressed={answer === false} onClick={() => answerWith(false)}><X size={18} aria-hidden="true" />Can&apos;t make it</button>
          </div>
          {waiting ? <small role="status">Saved on this phone. It will be sent when you&apos;re online.</small> : null}
        </div>
      ) : null}
      {celebrating && celebrate ? <Animation name={celebrate} loop={false} speed={SPEED[speed]} className="celebrate" onDone={() => setCelebrating(false)} /> : null}
    </>
  );
}

/** What is owed and, when the academy added its UPI ID, a button that opens the student's UPI app with the amount filled in. */
function PayPanel({ me: everything, content, today }: { me: AppPersonal; content: AppContent; today: string }) {
  // Google Play does not allow paying for a video course from inside the Android app, so this panel is about fees only.
  const me = isNative ? { ...everything, invoices: everything.invoices.filter((i) => !i.course) } : everything;
  const { upiId, payee, note } = content.settings.extras.pay;
  const [copied, setCopied] = useState(false);
  const { due, nextDue, late } = owed(me, today);
  const next = me.online?.pay ? unpaid(me)[0] : undefined;
  const copy = () => void navigator.clipboard?.writeText(upiId!).then(() => setCopied(true), () => undefined);
  const upi = upiId && me.branch.currency === "INR" ? `upi://pay?${new URLSearchParams({
    pa: upiId, pn: payee ?? me.branch.name, ...(due > 0 ? { am: (due / 100).toFixed(2) } : {}), cu: "INR", tn: `Fees ${me.student.code}`,
  }).toString().replaceAll("+", "%20")}` : null;
  return (
    <div className="pay bg-brand">
      <div><span>{due === 0 ? "Fees" : late ? "Overdue" : "To pay"}</span><b className="amount">{due > 0 ? money(due, me.branch.currency) : "All paid"}</b>
        {due > 0 && nextDue ? <span>{late ? "Was due" : "Due"} {plainDate(nextDue)}</span> : null}</div>
      {next ? <PayButton invoiceId={next.id} className="button">{`Pay ${money(next.dueMinor, next.currency)} now`}</PayButton> : null}
      {!next && due > 0 && upi ? <a className="button" href={upi}>Pay with a UPI app</a> : null}
      {!next && due > 0 && upiId ? <button type="button" className="chip" onClick={copy}><Copy size={16} aria-hidden="true" />{copied ? "Copied" : upiId}</button> : null}
      {note ? <p>{note}</p> : due > 0 ? <p>{next ? "UPI, cards and net banking. It is marked paid by itself." : upi ? "The front desk marks it as paid once the money arrives." : "Pay at the front desk."}</p> : null}
    </div>
  );
}

/** Oldest fee first. */
const unpaid = (me: AppPersonal) => me.invoices.filter((i) => i.dueMinor > 0).sort((a, b) => (a.dueDate ?? a.issueDate).localeCompare(b.dueDate ?? b.issueDate));

function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try { await action(); } catch (error) { setProblem(problemText(error)); } finally { setBusy(false); }
  };
  return { busy, problem, run };
}

function PayButton({ invoiceId, className, children }: { invoiceId: string; className: string; children: string }) {
  const { busy, problem, run } = useAction();
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void run(() => payInvoice(invoiceId))}>{busy ? "Opening..." : children}</button>
      {problem ? <p role="alert">{problem}</p> : null}
    </>
  );
}

const AUTOPAY_TEXT: Record<string, string> = {
  creating: "Being set up.", created: "Approve it once in your UPI app or bank to finish.", active: "Your fees are paid by themselves.", paused: "Paused.",
  pending: "The last payment failed. It will be tried again.", halted: "Stopped, because payments failed. Turn it off and set it up again.",
};

function AutopayPanel({ me }: { me: AppPersonal }) {
  const { busy, problem, run } = useAction();
  const [leaving, setLeaving] = useState(false);
  const on = me.autopay && AUTOPAY_TEXT[me.autopay.status] ? me.autopay : null;
  if (!on && !(me.online?.autopay && me.enrolments.length)) return null;
  return (
    <div className="section">
      <div className="card stack">
        <div className="row"><span className="row-main"><b>Autopay</b>
          <small>{on ? `${money(on.amountMinor, on.currency)}. ${AUTOPAY_TEXT[on.status]}${on.status === "active" && on.nextChargeAt ? ` Next on ${plainDate(dayKey(Date.parse(on.nextChargeAt), me.branch.timeZone))}.` : ""}` : "Approve once and every fee is paid on time. Turn it off here whenever you like."}</small></span>
          {on?.status === "active" ? <span className="tag good">On</span> : null}</div>
        {leaving ? (
          <div className="answer-buttons">
            <button type="button" className="button danger" disabled={busy} onClick={() => void run(async () => { await stopAutopay(); setLeaving(false); })}>Turn off autopay</button>
            <button type="button" className="button quiet" onClick={() => setLeaving(false)}>Keep it</button>
          </div>
        ) : (
          <div className="answer-buttons">
            {!on ? <button type="button" className="button quiet" disabled={busy} onClick={() => void run(startAutopay)}>{busy ? "Opening..." : "Set up autopay"}</button> : null}
            {on?.status === "created" ? <button type="button" className="button" disabled={busy} onClick={() => void run(startAutopay)}>Approve autopay</button> : null}
            {on ? <button type="button" className="button quiet" onClick={() => setLeaving(true)}>Turn off</button> : null}
          </div>
        )}
        {problem ? <p role="alert">{problem}</p> : null}
      </div>
    </div>
  );
}

/** Optional: a student may replace the password they started with (their mobile number). */
function PasswordPanel({ email }: { email: string | null }) {
  const [open, setOpen] = useState(false);
  const [login, setLogin] = useState(email ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [done, setDone] = useState(false);
  const { busy, problem, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await changePassword(login.trim(), current, next);
      setOpen(false);
      setCurrent("");
      setNext("");
      setDone(true);
    });
  };
  if (!open) {
    return (
      <>
        {done ? <p className="alert" role="status">Password changed.</p> : null}
        <button type="button" className="button quiet" onClick={() => { setOpen(true); setDone(false); }}>Change password</button>
      </>
    );
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <label className="field">Sign-in email
        <input type="email" autoComplete="username" autoCapitalize="none" required value={login} onChange={(e) => setLogin(e.target.value)} /></label>
      <label className="field">Current password
        <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label className="field">New password (12 characters or more)
        <input type="password" autoComplete="new-password" required minLength={12} value={next} onChange={(e) => setNext(e.target.value)} /></label>
      {problem ? <p className="alert bad" role="alert">{problem}</p> : null}
      <div className="answer-buttons">
        <button className="button" disabled={busy || isPreview()}>Save password</button>
        <button type="button" className="button quiet" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

/** Alerts on this phone, for the iPhone and browser version. */
function AlertSwitch() {
  const [state, setState] = useState<PushState | null>(isPreview() ? "off" : null);
  const { busy, problem, run } = useAction();
  useEffect(() => { if (!isPreview() && !isNative) void pushState(APP_SCOPE).then(setState, () => undefined); }, []);
  if (!state || state === "unsupported") return null;
  const change = () => run(async () => {
    if (isPreview()) setState(state === "on" ? "off" : "on");
    else setState(state === "on" ? await turnPushOff(APP_SCOPE, push) : await turnPushOn(APP_SCOPE, push));
  });
  return (
    <>
      <label>Alerts on this phone
        <input type="checkbox" role="switch" checked={state === "on"} disabled={busy || state === "blocked"} onChange={() => void change()} />
      </label>
      {state === "blocked" ? <p>Alerts are blocked in your phone&apos;s settings for this app.</p> : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </>
  );
}

export function Fees({ me, content, now }: ScreenProps) {
  const today = dayKey(now, me.branch.timeZone);
  return (
    <>
      <PayPanel me={me} content={content} today={today} />
      <div className="section stack">
        {me.enrolments.length ? me.enrolments.map((e) => <PlanCard key={e.id} item={e} today={today} />) : <Empty>No fee plan yet. The front desk can enrol you.</Empty>}
      </div>
      <AutopayPanel me={me} />
      {me.payments.length ? (
        <div className="section">
          <div className="section-head"><h2>Payments</h2></div>
          <ul className="card">{me.payments.map((p) => (
            <li key={p.id} className="row"><span className="row-main"><b>{money(p.amountMinor, p.currency)}</b><small>{paymentMethodLabel(p.method, p.gatewayMethod)}, {plainDate(dayKey(Date.parse(p.paidAt), me.branch.timeZone))}</small></span>
              {p.refundedMinor > 0 ? <span className="tag">{money(p.refundedMinor, p.currency)} refunded</span> : <span className="tag good">Received</span>}</li>
          ))}</ul>
        </div>
      ) : null}
      <div className="section">
        <div className="section-head"><h2>Invoices</h2></div>
        {me.invoices.length ? <ul className="card">{me.invoices.map((i) => (
          <li key={i.id} className="row"><span className="row-main"><b>{money(i.totalMinor, i.currency)}</b><small>{i.number}, {plainDate(i.issueDate)}</small></span>
            {i.dueMinor > 0 ? <span className={`tag${i.dueDate && i.dueDate < today ? " bad" : ""}`}>{money(i.dueMinor, i.currency)} due</span> : <span className="tag good">Paid</span>}</li>
        ))}</ul> : <Empty>No invoices yet.</Empty>}
      </div>
    </>
  );
}

export function Attendance({ me, now }: ScreenProps) {
  return <AttendanceCalendar days={me.attendance} today={dayKey(now, me.branch.timeZone)} browse />;
}

/** Everything under the bell. Lines that arrived since the last visit stay marked until the student leaves. */
export function Notices({ me, now, feed, seen }: ScreenProps & { feed: FeedItem[]; seen: number }) {
  const [before] = useState(seen);
  const newest = feed[0]?.at ?? 0;
  useEffect(() => markNoticesSeen(newest), [newest]);
  if (!feed.length) return <EmptyScreen icon={Bell} title="You're all caught up">Announcements, fee reminders and answers from the academy will be here.</EmptyScreen>;
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const groups = [
    { name: "Today", items: feed.filter((item) => dayKey(item.at, zone) === today) },
    { name: "Earlier", items: feed.filter((item) => dayKey(item.at, zone) !== today) },
  ];
  return groups.filter((g) => g.items.length).map((g) => (
    <section key={g.name} className="section feed">
      <div className="section-head"><h2>{g.name}</h2></div>
      <ul className="card">{g.items.map((item) => {
        const Icon = ICONS[item.icon];
        const isNew = item.at > before;
        const line = <>
          <span className="round-icon"><Icon size={21} aria-hidden="true" /></span>
          <span className="row-main"><b>{item.title}{isNew ? <span className="sr"> (new)</span> : null}</b>{item.body ? <p>{item.body}</p> : null}<small>{ago(item.at, now)}</small></span>
        </>;
        return <li key={item.key} className={isNew ? "new" : undefined}>{item.href
          ? <a className="row" href={item.href} {...(item.outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{line}<ChevronRight size={18} aria-hidden="true" style={{ alignSelf: "center" }} /></a>
          : <div className="row">{line}</div>}</li>;
      })}</ul>
    </section>
  ));
}

export function Profile({ data, me, theme }: ScreenProps & { theme: ThemeChoice }) {
  const [still, setStill] = useState(savedStill);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { student } = me;
  const pending = Object.keys(data.pendingReplies).length > 0;

  const requestDeletion = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await askForDeletion(reason.trim());
      setDeleting(false);
      setReason("");
      setMessage("Request sent. The academy will contact you before deleting anything.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not send the request.");
    }
  };

  return (
    <>
      <div className="card id-card">
        <b className="amount">{student.firstName} {student.lastName}</b>
        <span>Student ID {student.code}</span>
        <small>{[student.phone, student.email].filter(Boolean).join(", ") || "No contact details saved"}</small>
      </div>
      <div className="section">
        <div className="section-head"><h2>App</h2></div>
        <div className="card settings">
          <div>Colours<ThemePicker value={theme} /></div>
          <label>Reduce motion
            <input type="checkbox" role="switch" checked={still} onChange={(e) => { setStill(e.target.checked); saveStill(e.target.checked); }} />
          </label>
          <AlertSwitch />
          <p><span>Last updated</span><span>{data.syncedAt ? ago(data.syncedAt) : "Never"}</span></p>
          <p><span>App version</span><span>{new Date(__BUILT_AT__).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span></p>
        </div>
      </div>
      {message ? <p className="alert" role="status">{message}</p> : null}
      <div className="section stack">
        <PasswordPanel email={student.email} />
        {leaving ? (
          <div className="card stack" role="alertdialog" aria-label="Sign out">
            <p>Signing out removes your saved information from this phone.{pending ? " Your unsent event reply will be lost." : ""}</p>
            <div className="answer-buttons">
              <button type="button" className="button" onClick={() => void signOut()}>Sign out</button>
              <button type="button" className="button quiet" onClick={() => setLeaving(false)}>Stay signed in</button>
            </div>
          </div>
        ) : <button type="button" className="button quiet" onClick={() => setLeaving(true)}><LogOut size={18} aria-hidden="true" />Sign out</button>}
        {deleting ? (
          <form className="card stack" onSubmit={requestDeletion}>
            <label className="field">Why do you want your account deleted?
              <textarea required maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <div className="answer-buttons">
              <button className="button danger">Send request</button>
              <button type="button" className="button quiet" onClick={() => setDeleting(false)}>Keep my account</button>
            </div>
          </form>
        ) : <button type="button" className="text-button" onClick={() => { setDeleting(true); setMessage(null); }}>Delete my account</button>}
      </div>
    </>
  );
}
