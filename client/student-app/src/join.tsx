import { useEffect, useState, type FormEvent } from "react";
import { MeetingRoom } from "@/components/meetings/room";
import { meetingSocketUrl } from "@/lib/meetings/engine";
import type { MeetingTicket } from "@/lib/meetings/types";
import type { AppBrand } from "@/lib/student-app/config";
import { api } from "./lib/api";
import { dayName, time } from "./lib/dates";
import { problemText } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { Logo } from "./sign-in";

/** The page behind a class's share link, for anyone: a guest types a name and asks to come in. */
interface Shown { id: string; title: string; startsAt: string; endsAt: string; status: string; host: string; timeZone: string }
const NAME = "forge.guest.name";
const KEY = "forge.guest.key";
const read = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
/** The same browser stays the same guest, so someone a host removed cannot walk back in. */
function guestKey(): string {
  const held = read(KEY) || crypto.randomUUID();
  keep(KEY, held);
  return held;
}

export function GuestJoin({ brand, link, signedIn }: { brand: AppBrand | null; link: string; signedIn: boolean }) {
  const cut = link.lastIndexOf(".");
  const id = link.slice(0, cut);
  const code = link.slice(cut + 1);
  const [found, setFound] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState(() => read(NAME));
  const [inside, setInside] = useState(false);
  const [key] = useState(guestKey);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    const look = () => api<Shown>("POST", `/guest/live/${encodeURIComponent(id)}`, { code }).then((m) => { if (active) setFound(m); }, (error: unknown) => { if (active) setProblem(problemText(error)); });
    // A signed-in student of the academy goes to the class in their own app.
    if (signedIn) void api("GET", `/app/live/${encodeURIComponent(id)}`).then(() => { if (active) location.replace(hrefFor("live", id)); }, () => look());
    else void look();
    return () => { active = false; };
  }, [id, code, signedIn]);

  const when = found ? `${dayName(found.startsAt, found.timeZone, now)}, ${time(found.startsAt, found.timeZone)} to ${time(found.endsAt, found.timeZone)}` : "";
  if (inside && found) {
    return (
      <main className="page">
        <MeetingRoom title={found.title} when={`${when} with ${found.host}`} host={false} url={meetingSocketUrl(__API_ORIGIN__ || location.origin)}
          ticket={() => api<MeetingTicket>("POST", `/guest/live/${encodeURIComponent(id)}/ticket`, { code, name: name.trim(), key })}
          onClose={() => setInside(false)} />
      </main>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    keep(NAME, name.trim());
    setInside(true);
  };
  const over = found && (found.status === "ended" || found.status === "cancelled");
  return (
    <main className="sign-in">
      <div className="sign-in-stage"><Logo brand={brand} /></div>
      <h1>{found?.title ?? brand?.name ?? "Live class"}</h1>
      {found ? <p>{when} with {found.host}</p> : null}
      {problem ? <p className="alert bad" role="alert">{problem}</p> : null}
      {!found && !problem ? <p role="status">Opening the link…</p> : null}
      {over ? <p className="alert" role="status">{found.status === "cancelled" ? "This class is cancelled." : "This class is over."}</p> : null}
      {found && !over ? (
        <form onSubmit={submit}>
          <label className="field">Your name<input value={name} maxLength={40} required autoComplete="name" onChange={(e) => setName(e.target.value)} /></label>
          <button className="button" disabled={!name.trim()}>Ask to join</button>
          {signedIn ? null : <a className="text-button" href="#/home">I am a student, sign in</a>}
        </form>
      ) : null}
    </main>
  );
}
