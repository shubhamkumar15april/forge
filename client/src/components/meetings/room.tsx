"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera, CameraOff, Circle, Hand, LayoutGrid, Lock, Maximize, MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, RefreshCw, Settings2, Smile, Users, UserRound, Volume2, X, Share2
} from "lucide-react";
import { type MeetingEngine, type MeetingState } from "@/lib/meetings/engine";
import { arrange, fitGrid, pageOf, pageSize, type Tile as Shown } from "@/lib/meetings/layout";
import { sharpness } from "@/lib/meetings/quality";
import { mayUse, REACTIONS, type MeetingTicket } from "@/lib/meetings/types";
import { ChatPanel, Devices, Panel, PeoplePanel, Waiting } from "./panels";
import { ShareLink } from "./share";
import { RoomVideoOptions } from "./video-options";
import { MicLevel, Sound, Tile, Video } from "./tile";
import { useAwake, useMeeting, useNow, useSize, type Reaction } from "./use-meeting";
import "./room.css";

/** What the staff portal adds to the room: recording and inviting. */
export interface RoomExtras {
  /** A button for the control bar. */
  record?: (engine: MeetingEngine, state: MeetingState) => React.ReactNode;
  /** What to know after the class, such as where the recording is. */
  after?: string | null;
  /** Shown at the top of the people panel. */
  invite?: React.ReactNode;
}
export interface MeetingRoomProps extends RoomExtras {
  title: string;
  /** Such as "Today, 6:30 pm with Meera". */
  when: string;
  host: boolean;
  url: string;
  ticket: () => Promise<MeetingTicket>;
  /** Back to where the person came from. */
  onClose: () => void;
  onEnd?: () => Promise<void>;
  /** Called when the person goes in and comes out. */
  onInside?: (inside: boolean) => void;
}

export function MeetingRoom(props: MeetingRoomProps) {
  const [visit, setVisit] = useState(0);
  const { held, reactions } = useMeeting(visit, props);
  const inside = held ? !["ready", "closed"].includes(held.state.status) : false;
  const { onInside } = props;
  useEffect(() => { onInside?.(inside); }, [inside, onInside]);
  useAwake(inside);
  if (!held) return <div className="live" />;
  const { engine, state } = held;
  return (
    <div className="live">
      {state.status === "closed" ? <Over state={state} host={props.host} after={props.after} onAgain={() => setVisit((n) => n + 1)} onClose={props.onClose} />
        : state.room && (state.status === "in" || state.status === "reconnecting") ? <Inside key={visit} {...props} engine={engine} state={state} reactions={reactions} />
          : <Door {...props} engine={engine} state={state} />}
      <Notice state={state} />
    </div>
  );
}

function Notice({ state }: { state: MeetingState }) {
  const now = useNow();
  return <p className="live-notice" role="status">{state.notice && now - state.notice.at < 6_000 ? <span>{state.notice.text}</span> : null}</p>;
}

// ---------- Before and after ----------

function Door({ engine, state, title, when, host, onClose }: MeetingRoomProps & { engine: MeetingEngine; state: MeetingState }) {
  const waiting = state.status === "waiting";
  const joining = state.status === "connecting" || state.status === "reconnecting";
  return (
    <div className="live-door">
      <button type="button" className="live-icon close" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button>
      <div className="live-mirror">
        {state.cam ? <Video track={state.cam} mirror={engine.facing === "user"} /> : <span className="live-off"><CameraOff aria-hidden="true" />Your camera is off</span>}
        <div className="live-row">
          <button type="button" className="live-round" aria-pressed={state.mic} aria-label={state.mic ? "Switch the microphone off" : "Switch the microphone on"} onClick={() => void engine.setMic(!state.mic)}>{state.mic ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}</button>
          <button type="button" className="live-round" aria-pressed={Boolean(state.cam)} aria-label={state.cam ? "Switch the camera off" : "Switch the camera on"} onClick={() => void engine.setCam(!state.cam)}>{state.cam ? <Camera aria-hidden="true" /> : <CameraOff aria-hidden="true" />}</button>
        </div>
      </div>
      <div className="live-welcome">
        <h1>{state.ticket?.meeting.title ?? title}</h1>
        <p>{when}</p>
        {state.mic ? <MicLevel track={engine.voice} /> : null}
        {waiting ? (
          <p className="live-waiting" role="status"><i aria-hidden="true" />{state.wait === "host" ? "You're early. You go in by yourself when the host starts." : "The host has been asked to let you in. Keep this open."}</p>
        ) : (
          <button type="button" className="live-button accent big" disabled={joining} onClick={() => engine.join()}>{joining ? "Joining…" : host ? "Start or join" : "Join now"}</button>
        )}
        <Devices key={`${state.mic}${Boolean(state.cam)}`} engine={engine} music={false} />
        <p className="live-hint">Others see and hear you only after you join, with what is switched on here.</p>
      </div>
    </div>
  );
}

function Over({ state, host, after, onAgain, onClose }: { state: MeetingState; host: boolean; after?: string | null; onAgain: () => void; onClose: () => void }) {
  const left = state.code === 0;
  return (
    <div className="live-over">
      <h1>{left ? "You left the class" : state.code === 4000 ? "This class is over" : "You're not in the class"}</h1>
      {state.reason ? <p>{state.reason}</p> : null}
      {after ? <p className="live-after" role="status">{after}</p> : null}
      <div className="live-row">
        {state.code !== 4000 ? <button type="button" className="live-button accent big" onClick={onAgain}>{left ? "Join again" : "Try again"}</button> : null}
        <button type="button" className="live-button big" onClick={onClose}>{host ? "Back to live classes" : "Close"}</button>
      </div>
    </div>
  );
}

// ---------- In the class ----------

const canShare = () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function" && !/Android|iPhone|iPad/.test(navigator.userAgent);
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
function Elapsed({ since }: { since: number }) {
  const now = useNow();
  return <time>{clock(now - since)}</time>;
}

const PATHS: Record<MeetingState["path"], string> = {
  server: "The video goes through Cloudflare now.",
  direct: "You two are connected directly now, which uses none of the free data.",
  relay: "You two are connected through Cloudflare's relay now, because one of your networks blocks direct calls.",
};
type Open = "chat" | "people" | "settings" | "share" | null;
const GAP = 8;
/** Room for the Back and More buttons under a full page. */
const PAGER = 68;

function Inside({ engine, state, reactions, host, onEnd, record, invite }: MeetingRoomProps & { engine: MeetingEngine; state: MeetingState; reactions: Reaction[] }) {
  const room = state.room!;
  const me = state.people.find((p) => p.id === state.you);
  const [open, setOpen] = useState<Open>(null);
  const [menu, setMenu] = useState<"react" | "leave" | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [speaker, setSpeaker] = useState(false);
  const [talking, setTalking] = useState<string | null>(null);
  /** Who spoke, newest first. */
  const [lately, setLately] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [read, setRead] = useState(() => state.chat.at(-1)?.seq ?? 0);
  const [blocked, setBlocked] = useState(false);
  const [retry, setRetry] = useState(0);
  const [ending, setEnding] = useState(false);
  const [stage, size] = useSize<HTMLDivElement>();
  const root = useRef<HTMLDivElement>(null);
  const show = (next: Open) => { setMenu(null); setOpen(open === next ? null : next); };

  // Adjusted while drawing, as React suggests for state that follows other state.
  const loudest = state.speaking.find((id) => id !== state.you);
  if (loudest && loudest !== talking) setTalking(loudest);
  if (loudest && loudest !== lately[0]) setLately([loudest, ...lately.filter((id) => id !== loudest)].slice(0, 5));
  const newest = state.chat.at(-1)?.seq ?? 0;
  if (open === "chat" && read !== newest) setRead(newest);
  const unread = state.chat.filter((line) => line.seq > read && line.from !== state.you).length;
  const waiting = host ? state.people.filter((p) => p.waiting) : [];
  const share = host && state.ticket?.joinCode ? <ShareLink engine={engine} meetingId={state.ticket.meeting.id} code={state.ticket.joinCode} title={room.title} open={room.open} /> : null;

  // ---------- Which pictures, and how big ----------
  const { main, side } = arrange({ room, people: state.people, you: state.you, host, pinned, speaker, talking });
  const narrow = size.width < 640;
  const large = side.length > 0 || (main.length === 1 && (main[0]!.kind === "screen" || main[0]!.key === pinned));
  const perPage = pageSize(room.options.grid, narrow);
  const pages = Math.max(1, Math.ceil(main.length / perPage));
  const at = Math.min(page, pages - 1);
  const shown = pageOf(main, at, perPage, lately);
  const across = size.width > size.height * 1.1;
  const strip = side.length ? (across ? { width: Math.min(220, Math.round(size.width * 0.2)), height: 0 } : { width: 0, height: narrow ? 84 : 120 }) : { width: 0, height: 0 };
  const fits = across ? Math.max(1, Math.floor((size.height + GAP) / ((strip.width * 9) / 16 + GAP))) : Math.max(1, Math.floor((size.width + GAP) / ((strip.height * 16) / 9 + GAP)));
  const beside = Math.min(fits, room.options.grid);
  const besides = side.length > beside ? pageOf(side, 0, Math.max(1, beside - 1), lately) : side;
  const ratio = narrow && size.height > size.width && shown.length > 1 ? 1 : 16 / 9;
  const pager = pages > 1 && !large;
  const box = { width: size.width - (strip.width ? strip.width + GAP : 0), height: size.height - (strip.height ? strip.height + GAP : 0) - (pager ? PAGER : 0) };
  // One large picture may use the whole space; `contain` in the CSS keeps it uncropped.
  const grid = large || shown.length === 1 ? { columns: 1, ...box } : fitGrid(shown.length, box.width, box.height, ratio, GAP);

  const hidden = useHidden();
  const wanted = useMemo(() => {
    if (hidden || !grid.height) return "";
    const ratio = window.devicePixelRatio || 1;
    const scale = sharpness(room.options.saver, shown.length, ratio);
    const small = Math.round((strip.width ? (strip.width * 9) / 16 : strip.height) * sharpness(room.options.saver, 9, ratio));
    return JSON.stringify([...shown.map((t) => ({ key: t.key, height: Math.round(Math.min(grid.height, (grid.width * 9) / 16) * scale) })), ...besides.map((t) => ({ key: t.key, height: small }))]);
  }, [hidden, grid.height, grid.width, strip.width, strip.height, shown, besides, room.options.saver]);
  // Nothing is asked for while the app is in the background; the sound goes on.
  useEffect(() => { engine.watch(wanted ? JSON.parse(wanted) as { key: string; height: number }[] : []); }, [engine, wanted]);

  const picture = (t: Shown) => state.media.get(t.key) ?? null;
  const draw = (t: Shown, style?: React.CSSProperties) => (
    <Tile key={t.key} person={t.person} name={t.person.name} screen={t.kind === "screen"} track={picture(t)} speaking={t.kind === "cam" && state.speaking.includes(t.id)} spotlight={room.spotlight === t.id && t.kind === "cam"} style={style}
      pinned={pinned === t.key} onPin={main.length + side.length > 1 || pinned === t.key ? () => setPinned(pinned === t.key ? null : t.key) : undefined} />
  );
  const allowed = (right: "mic" | "cam" | "screen") => Boolean(me && mayUse(room, me, right));
  const alone = !main.length;
  const blockSound = useCallback(() => setBlocked(true), []);
  const sounds = [...state.media].filter(([key]) => key.endsWith("/mic") || key.endsWith("/sound"));

  return (
    <div className="live-room" ref={root} data-panel={open ?? undefined}>
      <header className="live-top">
        <h1>{room.title}</h1>
        {room.recording ? <span className="live-badge rec" role="status"><Circle aria-hidden="true" />Recording</span> : null}
        {room.locked ? <span className="live-badge"><Lock aria-hidden="true" />Locked</span> : null}
        <Elapsed since={room.startedAt} />
        <span className="grow" />
        {share ? <button type="button" className="live-button live-share-open" aria-expanded={open === "share"} onClick={() => show("share")}><Share2 aria-hidden="true" />Share link</button> : null}
        {main.length + side.length > 1 ? <button type="button" className="live-icon" aria-pressed={speaker} aria-label={speaker ? "Show everyone the same size" : "Show who is talking large"} onClick={() => { setPinned(null); setSpeaker(!speaker); }}>{speaker ? <LayoutGrid aria-hidden="true" /> : <UserRound aria-hidden="true" />}</button> : null}
        {typeof document !== "undefined" && document.fullscreenEnabled ? <button type="button" className="live-icon" aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())}><Maximize aria-hidden="true" /></button> : null}
      </header>

      <div className="live-middle">
        <div className="live-stage" ref={stage} data-across={across || undefined}>
          {alone ? (
            <div className="live-main" style={{ width: size.width, height: size.height }}>
              {me ? <Tile person={me} name="You" track={state.cam} mirror={engine.facing === "user"} speaking={false} style={{ width: size.width, height: size.height }} /> : null}
              <p className="live-alone">{room.format === "meeting" || host ? "Nobody else is here yet." : "The host is not here right now."}{share && open !== "share" ? <button type="button" className="live-button accent" onClick={() => show("share")}>Share link</button> : null}</p>
            </div>
          ) : (
            <div className="live-main" style={{ width: box.width, height: box.height }}>{shown.map((t) => draw(t, { width: grid.width, height: grid.height }))}</div>
          )}
          {besides.length ? (
            <div className="live-side" style={across ? { width: strip.width } : { height: strip.height }}>
              {besides.map((t) => draw(t, across ? { width: strip.width, height: Math.round((strip.width * 9) / 16) } : { height: strip.height, width: Math.round((strip.height * 16) / 9) }))}
              {side.length > besides.length ? <button type="button" className="live-button" onClick={() => show("people")}>+{side.length - besides.length}</button> : null}
            </div>
          ) : null}
          {!alone && state.cam ? <div className="live-self"><Video track={state.cam} mirror={engine.facing === "user"} />{room.spotlight === state.you ? <span>In the spotlight</span> : null}</div> : null}
          {pager ? (
            <nav className="live-pages" aria-label="More people">
              <button type="button" className="live-button" disabled={!at} onClick={() => setPage(at - 1)}>Back</button><span>{at + 1} of {pages}</span>
              <button type="button" className="live-button" disabled={at === pages - 1} onClick={() => setPage(at + 1)}>More</button>
            </nav>
          ) : null}
          <div className="live-reactions" aria-live="polite">
            {reactions.map((r) => <span key={r.id} style={{ left: `${10 + ((r.id * 37) % 70)}%` }}>{r.emoji}<small>{r.from === state.you ? "You" : state.people.find((p) => p.id === r.from)?.name.split(" ")[0]}</small></span>)}
          </div>
          {state.screen ? <p className="live-sharing"><MonitorUp aria-hidden="true" />You are sharing your screen<button type="button" className="live-button" onClick={() => void engine.setScreen(false)}>Stop</button></p> : null}
          {blocked ? <button type="button" className="live-button accent live-unblock" onClick={() => { setBlocked(false); setRetry((n) => n + 1); }}><Volume2 aria-hidden="true" />Tap to hear the class</button> : null}
          {state.status === "reconnecting" ? <p className="live-sharing" role="status"><RefreshCw aria-hidden="true" />Reconnecting…</p> : null}
          {waiting.length && open !== "people" ? (
            <div className="live-knock" role="alertdialog" aria-label="Someone is waiting">
              <h2>{waiting.length === 1 ? "Someone wants to join" : `${waiting.length} students want to join`}</h2>
              <Waiting engine={engine} people={waiting.slice(0, 3)} />
              {waiting.length > 3 ? <button type="button" className="live-button" onClick={() => show("people")}>See all {waiting.length}</button> : null}
            </div>
          ) : null}
        </div>

        {open === "chat" ? <ChatPanel engine={engine} state={state} onClose={() => setOpen(null)} />
          : open === "people" ? <PeoplePanel engine={engine} state={state} pinned={pinned} onPin={setPinned} onClose={() => setOpen(null)} invite={invite} />
            : open === "share" ? <Panel title="Share" onClose={() => setOpen(null)}><div className="live-scroll">{share}</div></Panel>
            : open === "settings" ? <Panel title="Settings" onClose={() => setOpen(null)}><div className="live-scroll"><Devices engine={engine} music={host} />{host ? <RoomVideoOptions engine={engine} options={room.options} /> : null}<p className="live-hint">Quality: {room.quality === "high" ? "Full HD" : room.quality === "saver" ? "small picture" : "HD"}. Each person receives a smaller picture when their screen or connection is small.</p>{host ? <p className="live-hint" role="status">{PATHS[state.path]}</p> : null}</div></Panel> : null}
      </div>

      <footer className="live-bar">
        <Control label={state.mic ? "Mute" : "Unmute"} on={state.mic} off={!allowed("mic")} onClick={() => void engine.setMic(!state.mic)} icon={state.mic ? Mic : MicOff} />
        <Control label={state.cam ? "Stop video" : "Start video"} on={Boolean(state.cam)} off={!allowed("cam")} onClick={() => void engine.setCam(!state.cam)} icon={state.cam ? Camera : CameraOff} />
        {state.cam && /Android|iPhone|iPad/.test(navigator.userAgent) ? <Control label="Flip" onClick={() => void engine.flipCamera()} icon={RefreshCw} /> : null}
        {canShare() && allowed("screen") ? <Control label={state.screen ? "Stop sharing" : "Share screen"} on={Boolean(state.screen)} onClick={() => void engine.setScreen(!state.screen)} icon={state.screen ? MonitorX : MonitorUp} /> : null}
        {record?.(engine, state)}
        <Control label={me?.hand ? "Lower hand" : "Raise hand"} on={Boolean(me?.hand)} onClick={() => engine.hand(!me?.hand)} icon={Hand} />
        <Pop open={menu === "react"} onClose={() => setMenu(null)} control={<Control label="React" expanded={menu === "react"} onClick={() => setMenu(menu === "react" ? null : "react")} icon={Smile} />}>
          <div className="live-emoji">{REACTIONS.map((emoji) => <button key={emoji} type="button" aria-label={`Send ${emoji}`} onClick={() => { engine.react(emoji); setMenu(null); }}>{emoji}</button>)}</div>
        </Pop>
        <Control label="Chat" on={open === "chat"} count={unread} onClick={() => show("chat")} icon={MessageSquare} />
        <Control label="People" on={open === "people"} count={waiting.length || undefined} onClick={() => show("people")} icon={Users} />
        <Control label="Settings" on={open === "settings"} onClick={() => show("settings")} icon={Settings2} />
        <Pop open={menu === "leave"} onClose={() => setMenu(null)} control={<Control label="Leave" danger expanded={onEnd ? menu === "leave" : undefined} onClick={() => (onEnd ? setMenu(menu === "leave" ? null : "leave") : void engine.leave())} icon={PhoneOff} />}>
          <button type="button" className="live-button" onClick={() => void engine.leave()}>Leave, the class goes on</button>
          <button type="button" className="live-button danger" disabled={ending} onClick={() => {
            setEnding(true);
            onEnd!().catch((error: unknown) => engine.notify(error instanceof Error ? error.message : "The class could not be ended.")).finally(() => setEnding(false));
          }}>{ending ? "Ending…" : "End class for everyone"}</button>
        </Pop>
      </footer>
      {sounds.map(([key, track]) => <Sound key={key} track={track} onBlocked={blockSound} retry={retry} />)}
    </div>
  );
}

export function Control({ label, icon: Icon, on, off, danger, count, expanded, onClick }: {
  label: string; icon: React.ComponentType<{ "aria-hidden"?: "true" }>; on?: boolean; off?: boolean; danger?: boolean; count?: number; expanded?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={`live-control${danger ? " danger" : ""}${off ? " off" : ""}`} aria-pressed={on} aria-expanded={expanded} aria-label={count ? `${label}, ${count} new` : label} onClick={onClick}>
      <Icon aria-hidden="true" />{count ? <b aria-hidden="true">{count > 9 ? "9+" : count}</b> : null}<span aria-hidden="true">{label}</span>
    </button>
  );
}

/** A small menu above its button. */
export function Pop({ open, onClose, control, children }: { open: boolean; onClose: () => void; control: React.ReactNode; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, onClose]);
  return <div className="live-pop" ref={ref}>{open ? <div>{children}</div> : null}{control}</div>;
}

function useHidden() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A glance at another window is not worth stopping for.
    const change = () => { clearTimeout(timer); if (document.visibilityState === "hidden") timer = setTimeout(() => setHidden(true), 5_000); else setHidden(false); };
    document.addEventListener("visibilitychange", change);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", change); };
  }, []);
  return hidden;
}

