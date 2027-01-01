import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarOff, ChevronRight, Clock, MapPin, User } from "lucide-react";
import type { AppBooking, AppLeave, AppSlot } from "@/lib/student-app/config";
import { slotDays, slotTimes } from "@/lib/student-app/time";
import { Empty, EmptyScreen } from "./components";
import { clock, dayKey, dayName, dayNumber, monthShort, shortDate, time, weekdayShort } from "./lib/dates";
import { askLeave, bookSlot, cancelBooking, cancelLeave, problemText, takenPlaces } from "./lib/requests";
import { hrefFor } from "./lib/route";
import type { ScreenProps } from "./screens";

/** Runs one request at a time and keeps its error text. */
function useRequest() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (task: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (problem) {
      setError(problemText(problem));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export const upcoming = (bookings: AppBooking[], now: number) => bookings.filter((b) => b.status === "booked" && Date.parse(b.endsAt) > now);

function BookingRow({ booking, zone, now }: { booking: AppBooking; zone: string; now: number }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useRequest();
  const open = Date.parse(booking.startsAt) - booking.cancelHours * 3_600_000 > now;
  return (
    <li className="card">
      <div className="link-card">
        <span className="date-tile" aria-hidden="true"><b>{dayNumber(booking.startsAt, zone)}</b>{monthShort(booking.startsAt, zone)}</span>
        <span className="row-main"><b>{booking.name}</b><small>{[`${dayName(booking.startsAt, zone, now)}, ${time(booking.startsAt, zone)}`, booking.room].filter(Boolean).join(", ")}</small></span>
        {open && !asking ? <button type="button" className="chip quiet" aria-label={`Cancel ${booking.name}`} onClick={() => setAsking(true)}>Cancel</button> : null}
      </div>
      {asking ? (
        <div className="answer-buttons" style={{ marginTop: 14 }}>
          <button type="button" className="button danger" disabled={busy} onClick={() => void run(() => cancelBooking(booking.id)).then((ok) => { if (ok) setAsking(false); })}>{busy ? "Cancelling…" : "Cancel booking"}</button>
          <button type="button" className="button quiet" onClick={() => setAsking(false)}>Keep it</button>
        </div>
      ) : null}
      {error ? <p className="alert bad" role="alert" style={{ margin: "12px 0 0" }}>{error}</p> : null}
    </li>
  );
}

export function Bookings({ bookings, zone, now }: { bookings: AppBooking[]; zone: string; now: number }) {
  return <ul className="stack">{upcoming(bookings, now).map((b) => <BookingRow key={b.id} booking={b} zone={zone} now={now} />)}</ul>;
}

export function Slots({ me, content, now }: ScreenProps) {
  const zone = me.branch.timeZone;
  const mine = upcoming(me.bookings, now);
  if (!mine.length && !content.slots.length) return <EmptyScreen icon={Clock} title="Nothing to book yet">Personal training, studio practice and other bookable times will be here.</EmptyScreen>;
  return (
    <>
      {mine.length ? <div className="section"><div className="section-head"><h2>My bookings</h2></div><Bookings bookings={me.bookings} zone={zone} now={now} /></div> : null}
      <div className="section">
        {mine.length ? <div className="section-head"><h2>Book a slot</h2></div> : null}
        {content.slots.length ? <div className="stack">{content.slots.map((slot) => (
          <a key={slot.id} className="card link-card" href={hrefFor("slots", slot.id)}>
            <span className="round-icon"><Clock size={22} aria-hidden="true" /></span>
            <span className="row-main"><b>{slot.name}</b><small>{[`${clock(slot.startTime)} to ${clock(slot.endTime)}`, slot.instructor && `with ${slot.instructor}`].filter(Boolean).join(", ")}</small></span>
            <ChevronRight size={18} aria-hidden="true" />
          </a>
        ))}</div> : <Empty>Nothing else can be booked right now.</Empty>}
      </div>
    </>
  );
}

/** Choose a day, choose a time, confirm. */
export function SlotDetail({ me, content, now, id }: ScreenProps & { id: string }) {
  const slot = content.slots.find((s) => s.id === id);
  if (!slot) return <Empty>This slot is no longer offered.</Empty>;
  return <Booker key={slot.id} slot={slot} me={me} now={now} />;
}

function Booker({ slot, me, now }: { slot: AppSlot; me: ScreenProps["me"]; now: number }) {
  const zone = me.branch.timeZone;
  const today = dayKey(now, zone);
  const days = slotDays(slot, today).filter((day) => slotTimes(slot, day, zone).some((at) => Date.parse(at) > now));
  const [day, setDay] = useState(days[0] ?? "");
  const [chosen, setChosen] = useState<string | null>(null);
  const [taken, setTaken] = useState<Map<number, number> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [booked, setBooked] = useState<string | null>(null);
  const { busy, error, run } = useRequest();
  const load = useCallback(() => takenPlaces(slot.id).then(
    (places) => { setTaken(places); setLoadError(null); },
    (problem: unknown) => setLoadError(problemText(problem)),
  ), [slot.id]);
  useEffect(() => { void load(); }, [load]);

  const mine = new Set(upcoming(me.bookings, now).filter((b) => b.slotId === slot.id).map((b) => Date.parse(b.startsAt)));
  const full = mine.size >= slot.maxActive;
  const confirm = () => {
    const at = chosen!;
    void run(() => bookSlot(slot.id, at)).then((ok) => {
      setChosen(null);
      if (ok) setBooked(at);
      void load();
    });
  };
  const label = (at: string) => `${dayName(at, zone, now)}, ${time(at, zone)}`;
  return (
    <>
      <div className="slot-head">
        <h2 className="page-title" style={{ margin: 0 }}>{slot.name}</h2>
        <p className="facts">
          <span><Clock size={17} aria-hidden="true" />{slot.slotMinutes} minutes</span>
          {slot.instructor ? <span><User size={17} aria-hidden="true" />{slot.instructor}</span> : null}
          {slot.room ? <span><MapPin size={17} aria-hidden="true" />{slot.room}</span> : null}
        </p>
        {slot.details ? <p>{slot.details}</p> : null}
      </div>
      {booked ? <p className="alert" role="status" style={{ background: "var(--good-bg)", color: "var(--good)" }}>Booked for {label(booked)}.</p> : null}
      {error ? <p className="alert bad" role="alert">{error}</p> : null}
      {full ? <p className="alert">You hold {slot.maxActive} upcoming {slot.maxActive === 1 ? "booking" : "bookings"} here, which is the most allowed. Cancel one to choose another time.</p> : null}
      {!days.length ? <Empty>No times in the next {slot.daysAhead} days.</Empty> : (
        <>
          <div className="date-strip" role="group" aria-label="Day">
            {days.map((d) => (
              <button key={d} type="button" aria-pressed={d === day} onClick={() => { setDay(d); setChosen(null); }}>
                {weekdayShort(d)}<b>{Number(d.slice(8))}</b>{shortDate(d).split(" ")[1]}
              </button>
            ))}
          </div>
          {loadError ? <div className="empty"><p>{loadError}</p><button type="button" className="chip" onClick={() => void load()}>Try again</button></div>
            : !taken ? <p className="empty" role="status">Checking free places…</p> : (
              <div className="times" role="group" aria-label="Time">
                {slotTimes(slot, day, zone).filter((at) => Date.parse(at) > now).map((at) => {
                  const left = Math.max(0, slot.places - (taken.get(Date.parse(at)) ?? 0));
                  const own = mine.has(Date.parse(at));
                  return (
                    <button key={at} type="button" className={own ? "mine" : undefined} disabled={own || !left || full} aria-pressed={chosen === at} onClick={() => { setChosen(chosen === at ? null : at); setBooked(null); }}>
                      {time(at, zone)}<small>{own ? "Booked" : !left ? "Full" : slot.places === 1 ? "Free" : `${left} left`}</small>
                    </button>
                  );
                })}
              </div>
            )}
          <small style={{ display: "block", marginTop: 16 }}>{slot.cancelHours ? `You can cancel up to ${slot.cancelHours} ${slot.cancelHours === 1 ? "hour" : "hours"} before.` : "You can cancel any time before it starts."}</small>
        </>
      )}
      {chosen ? <div className="confirm"><span className="row-main"><b>{label(chosen)}</b><small>{slot.name}</small></span><button type="button" className="button" disabled={busy} onClick={confirm}>{busy ? "Booking…" : "Book"}</button></div> : null}
    </>
  );
}

// ---------- Leave ----------

const LEAVE_LABEL: Record<AppLeave["status"], { text: string; tone: string }> = {
  pending: { text: "Waiting", tone: "" }, approved: { text: "Approved", tone: " good" }, declined: { text: "Not approved", tone: " bad" }, cancelled: { text: "Cancelled", tone: "" },
};

export function Leave({ me, content, now }: ScreenProps) {
  const today = dayKey(now, me.branch.timeZone);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useRequest();
  const { note } = content.settings.extras.leave;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSent(false);
    void run(() => askLeave({ fromDate: from, toDate: to || from, reason: reason.trim() })).then((ok) => {
      if (!ok) return;
      setFrom(""); setTo(""); setReason(""); setSent(true);
    });
  };
  return (
    <>
      <form className="card form section" onSubmit={submit}>
        <h2>Ask for leave</h2>
        {note ? <p className="prose" style={{ margin: 0 }}>{note}</p> : null}
        <div className="two">
          <label className="field">First day<input type="date" required min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (to && to < e.target.value) setTo(e.target.value); }} /></label>
          <label className="field">Last day<input type="date" required min={from || today} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="field">Reason<textarea required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {error ? <p className="alert bad" role="alert">{error}</p> : null}
        {sent ? <p className="alert" role="status">Sent. You&apos;ll get a notification with the answer.</p> : null}
        <button className="button" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
      </form>
      <div className="section">
        <div className="section-head"><h2>My requests</h2></div>
        {me.leave.length ? <ul className="stack">{me.leave.map((l) => <LeaveRow key={l.id} leave={l} today={today} />)}</ul>
          : <div className="empty"><CalendarOff size={28} strokeWidth={1.6} aria-hidden="true" /><p>No leave asked for yet.</p></div>}
      </div>
    </>
  );
}

function LeaveRow({ leave, today }: { leave: AppLeave; today: string }) {
  const { busy, error, run } = useRequest();
  const state = LEAVE_LABEL[leave.status];
  const open = leave.status === "pending" || (leave.status === "approved" && leave.fromDate > today);
  return (
    <li className="card notice">
      <div className="plan-head"><h3>{leave.fromDate === leave.toDate ? shortDate(leave.fromDate) : `${shortDate(leave.fromDate)} to ${shortDate(leave.toDate)}`}</h3><span className={`tag${state.tone}`}>{state.text}</span></div>
      <p>{leave.reason}</p>
      {leave.staffNote ? <small>From the academy: {leave.staffNote}</small> : null}
      {open ? <button type="button" className="text-button" style={{ justifySelf: "start" }} disabled={busy} onClick={() => void run(() => cancelLeave(leave.id))}>{busy ? "Cancelling…" : "Cancel this request"}</button> : null}
      {error ? <p className="alert bad" role="alert">{error}</p> : null}
    </li>
  );
}
