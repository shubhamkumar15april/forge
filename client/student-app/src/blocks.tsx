import { Fragment, useEffect, useRef, useState } from "react";
import { CalendarCheck, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Clock, IdCard, MapPin, Trophy, User, Video, Wallet, type LucideIcon } from "lucide-react";
import type { AppBanner, AppContent, AppEvent, AppLink, AppMenuItem, AppMotion, AppPersonal, AppSettings, CardKey } from "@/lib/student-app/config";
import { diffDaysIso } from "@/lib/format";
import { Animation, Beats, DateTile, Empty, Picture, SPEED } from "./components";
import { clock, dayKey, dayName, dayNumber, fullDate, money, monthName, monthShort, plainDate, shortDate, time } from "./lib/dates";
import { ICONS } from "./icons";
import { hrefFor, targetHref } from "./lib/route";
import { useStill } from "./lib/theme";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Banners and events arrive ahead of time, so they also start and end on time offline. */
export const isLive = (item: { startsAt: string; endsAt: string | null }, now: number) =>
  Date.parse(item.startsAt) <= now && (!item.endsAt || Date.parse(item.endsAt) > now);

function BannerCard({ banner, motion }: { banner: AppBanner; motion: AppMotion }) {
  const link = banner.buttonTarget ? targetHref(banner.buttonTarget) : null;
  const outside = link?.outside ? { target: "_blank", rel: "noopener noreferrer" } : {};
  if (banner.pictureOnly && banner.imageRef) {
    const poster = <Picture source={banner.imageRef} alt={banner.title} className="poster" />;
    return link ? <a className={`banner bg-${banner.background}`} href={link.href} aria-label={banner.title} {...outside}>{poster}</a>
      : <div className={`banner bg-${banner.background}`}>{poster}</div>;
  }
  return (
    <article className={`banner bg-${banner.background}${banner.imageRef ? " with-picture" : ""}`}>
      {banner.imageRef ? <Picture source={banner.imageRef} className="banner-picture" /> : null}
      {banner.animationRef ? <Animation name={banner.animationRef} speed={SPEED[motion.speed]} className="banner-animation" /> : null}
      <div className="banner-text">
        <h3>{banner.title}</h3>
        {banner.body ? <p>{banner.body}</p> : null}
        {link && banner.buttonLabel ? (
          <a className="banner-button" href={link.href} {...outside}>{banner.buttonLabel}</a>
        ) : null}
      </div>
    </article>
  );
}

export function Banners({ banners, motion, now }: { banners: AppBanner[]; motion: AppMotion; now: number }) {
  const still = useStill();
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const live = banners.filter((b) => isLive(b, now));
  const count = live.length;

  // Each move, by the app or by the student, starts the wait again, so a banner is always shown for its full time.
  useEffect(() => {
    const box = track.current;
    if (!box || count < 2 || motion.bannerSeconds === 0 || still) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hold = () => clearTimeout(timer);
    const wait = () => { hold(); timer = setTimeout(next, motion.bannerSeconds * 1000); };
    const next = () => {
      wait();
      // Someone moving through the banners with a keyboard keeps their place.
      if (document.visibilityState !== "visible" || box.matches(":focus-visible") || box.querySelector(":focus-visible")) return;
      const to = (Math.round(box.scrollLeft / box.clientWidth) + 1) % count;
      box.scrollTo({ left: to * box.clientWidth, behavior: "smooth" });
    };
    const on = { scroll: wait, touchstart: hold, touchend: wait, touchcancel: wait };
    for (const [name, run] of Object.entries(on)) box.addEventListener(name, run, { passive: true });
    wait();
    return () => {
      hold();
      for (const [name, run] of Object.entries(on)) box.removeEventListener(name, run);
    };
  }, [count, motion.bannerSeconds, still]);

  if (!count) return null;
  return (
    <div className="banners" role="group" aria-label="Banners">
      <div
        ref={track}
        className="banner-track"
        tabIndex={count > 1 ? 0 : undefined}
        onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
      >
        {live.map((b) => <BannerCard key={b.id} banner={b} motion={motion} />)}
      </div>
      {count > 1 ? <div className="dots" aria-hidden="true">{live.map((b, i) => <i key={b.id} className={i === index ? "on" : ""} />)}</div> : null}
    </div>
  );
}

export function ClassRow({ item, zone, day }: { item: AppPersonal["classes"][number]; zone: string; day?: string }) {
  const cancelled = item.status === "cancelled";
  return (
    <li className={`row${cancelled ? " off" : ""}`}>
      <span className="row-time"><b>{time(item.startsAt, zone)}</b>{time(item.endsAt, zone)}</span>
      <span className="row-main">
        <b>{day ?? item.name}</b>
        <small>{[item.room, item.instructor].filter(Boolean).join(", ") || (item.meetingUrl ? "Online" : "Studio")}</small>
      </span>
      {cancelled ? <span className="tag bad">Cancelled</span>
        : item.booking === "waitlisted" ? <span className="tag">Waitlist</span>
          : item.meetingUrl ? <a className="chip" href={item.meetingUrl} target="_blank" rel="noopener noreferrer"><Video size={15} aria-hidden="true" />Join</a> : null}
    </li>
  );
}

export function ClassList({ me, now, limit }: { me: AppPersonal; now: number; limit?: number }) {
  const zone = me.branch.timeZone;
  const items = me.classes.filter((c) => Date.parse(c.endsAt) > now).slice(0, limit);
  if (!items.length) return <Empty>No classes in the next two weeks. New ones show up here as soon as they are scheduled.</Empty>;
  const days = new Map<string, AppPersonal["classes"]>();
  for (const item of items) days.set(dayKey(item.startsAt, zone), [...(days.get(dayKey(item.startsAt, zone)) ?? []), item]);
  return (
    <div className="day-list">
      {[...days.entries()].map(([key, list]) => (
        <div key={key} className="card">
          <h3 className="day">{dayName(list[0]!.startsAt, zone, now)}</h3>
          <ul>{list.map((c) => <ClassRow key={c.id} item={c} zone={zone} />)}</ul>
        </div>
      ))}
    </div>
  );
}

export function EventCard({ event, zone, going }: { event: AppEvent; zone: string; going: boolean | undefined }) {
  return (
    <a className="card event" href={hrefFor("events", event.id)}>
      <DateTile day={dayNumber(event.startsAt, zone)} month={monthShort(event.startsAt, zone)} />
      <span className="row-main">
        <b>{event.title}</b>
        <small>{[time(event.startsAt, zone), event.venue].filter(Boolean).join(", ")}</small>
      </span>
      {event.status === "cancelled" ? <span className="tag bad">Cancelled</span>
        : going ? <span className="tag good">Going</span> : <ChevronRight size={18} aria-hidden="true" />}
    </a>
  );
}

export function EventList({ events, me, now, replies, limit }: {
  events: AppEvent[]; me: AppPersonal; now: number; replies: (id: string) => boolean | undefined; limit?: number;
}) {
  const items = events.filter((e) => Date.parse(e.endsAt) > now).slice(0, limit);
  if (!items.length) return <Empty>No events yet. Workshops and shows will be listed here.</Empty>;
  return <div className="stack">{items.map((e) => <EventCard key={e.id} event={e} zone={me.branch.timeZone} going={replies(e.id)} />)}</div>;
}

type Enrolment = AppPersonal["enrolments"][number];

export function enrolmentState(e: Enrolment, today: string): { label: string; tone: "" | " good" | " bad"; current: boolean } {
  if (e.status === "cancelled") return { label: "Cancelled", tone: "", current: false };
  if (e.endDate < today) return { label: "Ended", tone: " bad", current: false };
  if (e.startDate > today) return { label: `From ${shortDate(e.startDate)}`, tone: "", current: false };
  return e.status === "frozen" ? { label: "Paused", tone: "", current: true } : { label: "Active", tone: " good", current: true };
}

const daysLeft = (endDate: string, today: string) => {
  const days = diffDaysIso(endDate, today);
  return days === 0 ? "Last day today" : days === 1 ? "1 day left" : `${days} days left`;
};

export function owed(me: AppPersonal, today: string) {
  const open = me.invoices.filter((i) => i.dueMinor > 0);
  const nextDue = open.flatMap((i) => i.dueDate ?? []).sort()[0];
  return { due: open.reduce((sum, i) => sum + i.dueMinor, 0), nextDue, late: Boolean(nextDue && nextDue < today) };
}

/** What each summary card says: a big value, one short note and where a tap leads. */
function cardFacts(key: CardKey, me: AppPersonal, events: AppEvent[], now: number): { value: string; note: string; href: string; icon: LucideIcon } {
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const current = me.enrolments.filter((e) => enrolmentState(e, today).current);
  switch (key) {
    case "plans":
      return { value: String(current.length), note: current.length ? current.map((e) => e.plan).join(", ") : "Ask the front desk", href: hrefFor("fees"), icon: IdCard };
    case "expiry": {
      const end = current.map((e) => e.endDate).sort()[0];
      const last = me.enrolments.filter((e) => e.status !== "cancelled" && e.endDate < today).map((e) => e.endDate).sort().at(-1);
      const renewed = me.enrolments.some((e) => e.status !== "cancelled" && e.startDate > today);
      return {
        value: end ?? last ? shortDate((end ?? last)!) : "None", href: hrefFor("fees"), icon: CalendarClock,
        note: end ? (renewed ? "Already renewed" : daysLeft(end, today)) : renewed ? "Next plan is ready" : last ? "Ended" : "No fee plan yet",
      };
    }
    case "balance": {
      const { due, nextDue, late } = owed(me, today);
      return { value: money(due, me.branch.currency), note: due === 0 ? "All paid" : nextDue ? `${late ? "Was due" : "Due"} ${shortDate(nextDue)}` : "To pay", href: hrefFor("fees"), icon: Wallet };
    }
    case "attendance": {
      const days = me.attendance.filter((d) => d.startsWith(today.slice(0, 7)));
      return { value: String(days.length), note: me.attendance[0] ? `Last on ${shortDate(me.attendance[0])}` : "No visits yet", href: hrefFor("attendance"), icon: CalendarCheck };
    }
    case "next_class": {
      const next = me.classes.find((c) => c.status !== "cancelled" && Date.parse(c.endsAt) > now);
      return { value: next ? time(next.startsAt, zone) : "None", note: next ? `${dayName(next.startsAt, zone, now)}, ${next.name}` : "Nothing scheduled", href: hrefFor("classes"), icon: CalendarDays };
    }
    case "events": {
      const coming = events.filter((e) => e.status !== "cancelled" && Date.parse(e.endsAt) > now);
      return { value: String(coming.length), note: coming[0]?.title ?? "Nothing planned yet", href: hrefFor("events"), icon: Trophy };
    }
  }
}

export function Cards({ settings, me, events, now }: { settings: AppSettings; me: AppPersonal; events: AppEvent[]; now: number }) {
  return (
    <div className={`tiles ${settings.look.cards}`}>
      {settings.cards.filter((c) => c.visible).map((card) => {
        const { value, note, href, icon: Icon } = cardFacts(card.key, me, events, now);
        return (
          <a key={card.key} href={href} className={`tile ${card.key}`}>
            <span className="tile-label">{card.label}</span><Icon size={20} aria-hidden="true" />
            <b className={value.length > 7 ? "long" : undefined}>{value}</b>
            <span className="tile-note">{note}</span>
          </a>
        );
      })}
    </div>
  );
}

/** One enrolment: how far through it is, and what is paid. */
export function PlanCard({ item, today }: { item: Enrolment; today: string }) {
  const state = enrolmentState(item, today);
  const length = Math.max(1, diffDaysIso(item.endDate, item.startDate) + 1);
  const used = Math.min(1, Math.max(0, (diffDaysIso(today, item.startDate) + 1) / length));
  const { totalMinor, paidMinor = 0, currency } = item;
  return (
    <article className="card plan">
      <div className="plan-head"><h3>{item.plan}</h3><span className={`tag${state.tone}`}>{state.label}</span></div>
      <p><span>{shortDate(item.startDate)} to {plainDate(item.endDate)}</span>{state.current ? <b>{daysLeft(item.endDate, today)}</b> : null}</p>
      {state.current ? <Beats value={used} label={`${Math.round(used * 100)}% of this plan used`} /> : null}
      {totalMinor !== undefined && item.status !== "cancelled" ? (
        <dl>
          <div><dt>Fee</dt><dd>{money(totalMinor, currency)}</dd></div>
          <div><dt>Paid</dt><dd>{money(paidMinor, currency)}</dd></div>
          <div className={totalMinor > paidMinor ? "owing" : undefined}><dt>Balance</dt><dd>{money(Math.max(0, totalMinor - paidMinor), currency)}</dd></div>
        </dl>
      ) : null}
    </article>
  );
}

/** Current and coming plans; if there are none, the latest one, so the student sees when it ended. */
export function CurrentPlans({ me, today }: { me: AppPersonal; today: string }) {
  const running = me.enrolments.filter((e) => e.status !== "cancelled" && e.endDate >= today);
  const shown = running.length ? running : me.enrolments.slice(0, 1);
  if (!shown.length) return <Empty>No fee plan yet. The front desk can enrol you.</Empty>;
  return <div className="stack">{shown.map((e) => <PlanCard key={e.id} item={e} today={today} />)}</div>;
}

export function FeeSummary({ me, today }: { me: AppPersonal; today: string }) {
  const { due, nextDue, late } = owed(me, today);
  const plan = me.enrolments.find((e) => enrolmentState(e, today).current) ?? me.enrolments[0];
  return (
    <a className={`card fee${late ? " late" : ""}`} href={hrefFor("fees")}>
      <span className="row-main">
        <small>{due > 0 ? (late ? "Overdue" : "To pay") : "Fees"}</small>
        <b className="amount">{due > 0 ? money(due, me.branch.currency) : "All paid"}</b>
        <small>
          {due > 0 && nextDue ? `${late ? "Was due" : "Due"} ${plainDate(nextDue)}`
            : plan ? `${plan.plan}, until ${plainDate(plan.endDate)}` : "No fee plan yet"}
        </small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </a>
  );
}

export function NoticeList({ items, zone, limit }: { items: AppContent["announcements"]; zone: string; limit?: number }) {
  if (!items.length) return <Empty>No announcements right now.</Empty>;
  return (
    <div className="stack">
      {items.slice(0, limit).map((a) => (
        <article key={a.id} className="card notice">
          <h3>{a.title}</h3>
          <p>{a.body}</p>
          <small>{fullDate(a.publishAt, zone)}</small>
        </article>
      ))}
    </div>
  );
}

const shiftMonth = (month: string, by: number) => {
  const [y = 0, m = 1] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
/** How many months back the app holds attendance for: the server sends the last 92 days attended. */
const MONTHS_BACK = 2;

/** A month with the attended days filled in. With `browse`, the student can step back. */
export function AttendanceCalendar({ days, today, browse = false }: { days: string[]; today: string; browse?: boolean }) {
  const [back, setBack] = useState(0);
  const month = shiftMonth(today, -back);
  const total = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const blanks = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  const attended = new Set(days.filter((d) => d.startsWith(month)));
  return (
    <div className="card calendar">
      <div className="calendar-head">
        <h3>{monthName(month)}</h3>
        {browse ? <span>
          <button type="button" className="icon-button" aria-label="Month before" disabled={back >= MONTHS_BACK} onClick={() => setBack(back + 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label="Month after" disabled={back === 0} onClick={() => setBack(back - 1)}><ChevronRight size={20} aria-hidden="true" /></button>
        </span> : null}
      </div>
      <p aria-live="polite"><b className="amount">{attended.size}</b> {attended.size === 1 ? "day" : "days"} attended</p>
      <div className="days" aria-hidden="true">
        {WEEKDAYS.map((d) => <small key={d}>{d[0]}</small>)}
        {Array.from({ length: total }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, "0")}`;
          return <i key={day} style={i === 0 ? { gridColumnStart: blanks + 1 } : undefined} className={`${attended.has(day) ? "hit" : day > today ? "ahead" : ""}${day === today ? " today" : ""}`}>{i + 1}</i>;
        })}
      </div>
    </div>
  );
}

type Batch = AppPersonal["batches"][number];

export function BatchCard({ batch, today }: { batch: Batch; today: string }) {
  const facts = [
    { icon: Clock, text: `${clock(batch.startTime)}, ${batch.durationMinutes} minutes` },
    { icon: MapPin, text: batch.room },
    { icon: User, text: batch.instructor },
  ];
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  return (
    <article className="card batch">
      <div className="plan-head">
        <h3>{batch.color ? <i style={{ background: batch.color }} aria-hidden="true" /> : null}{batch.name}</h3>
        <span className="tag">{batch.level ? `${batch.style}, ${batch.level}` : batch.style}</span>
      </div>
      <div className="week" role="img" aria-label={`Every ${batch.weekdays.map((d) => WEEKDAYS[d - 1]).join(", ")}`}>
        {WEEKDAYS.map((d, i) => <span key={d} className={`${batch.weekdays.includes(i + 1) ? "on" : ""}${weekday === i + 1 ? " today" : ""}`}>{d[0]}</span>)}
      </div>
      <div className="batch-facts">
        {facts.filter((f) => f.text).map(({ icon: Icon, text }) => <Fragment key={text}><Icon size={18} aria-hidden="true" /><span>{text}</span></Fragment>)}
      </div>
    </article>
  );
}

export function Batches({ me, today }: { me: AppPersonal; today: string }) {
  if (!me.batches.length) return <Empty>You are not in a batch yet. Ask the front desk to add you.</Empty>;
  return <div className="stack">{me.batches.map((b) => <BatchCard key={b.id} batch={b} today={today} />)}</div>;
}

/** The first screens of the side menu as round buttons. */
export function Shortcuts({ menu }: { menu: AppMenuItem[] }) {
  return (
    <nav className="shortcuts" aria-label="Shortcuts">
      {menu.filter((item) => item.visible && item.target !== "screen:home").slice(0, 8).map((item) => {
        const Icon = ICONS[item.icon];
        const link = targetHref(item.target);
        return <a key={item.target + item.label} href={link.href} {...(link.outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}><span><Icon size={25} strokeWidth={1.9} aria-hidden="true" /></span>{item.label}</a>;
      })}
    </nav>
  );
}

export function Links({ links }: { links: AppLink[] }) {
  if (!links.length) return null;
  return (
    <div className="links">
      {links.map((l) => {
        const Icon = ICONS[l.icon];
        return <a key={`${l.label}${l.url}`} href={l.url} target="_blank" rel="noopener noreferrer"><Icon size={20} aria-hidden="true" />{l.label}</a>;
      })}
    </div>
  );
}
