"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, Hand, Lock, LockOpen, MessageSquare, Mic, MicOff, MonitorUp, MoreVertical, Pin, SendHorizontal, Star, UserMinus, X } from "lucide-react";
import type { MeetingEngine, MeetingState } from "@/lib/meetings/engine";
import { initials } from "@/lib/meetings/layout";
import { mayUse, type Person, type Right, type RoomMessage } from "@/lib/meetings/types";

export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <section className="live-panel" aria-label={title}>
      <header><h2>{title}</h2><button type="button" className="live-icon" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}><X aria-hidden="true" /></button></header>
      {children}
    </section>
  );
}

const LINK = /(https:\/\/[^\s<>"']+)/g;
const withLinks = (text: string) => text.split(LINK).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part));

export function ChatPanel({ engine, state, onClose }: { engine: MeetingEngine; state: MeetingState; onClose: () => void }) {
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const me = state.people.find((p) => p.id === state.you);
  const allowed = Boolean(me && state.room && mayUse(state.room, me, "chat"));
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [state.chat.length]);
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <Panel title="Chat" onClose={onClose}>
      <ol className="live-chat" ref={list} aria-live="polite">
        {state.chat.length ? null : <li className="live-empty">Messages here are gone when the class ends.</li>}
        {state.chat.map((line: RoomMessage) => (
          <li key={line.seq} className={line.from === state.you ? "own" : undefined}>
            <small>{line.from === state.you ? "You" : line.name}{line.host && line.from !== state.you ? " (host)" : ""} · {time(line.at)}</small>
            <p>{withLinks(line.text)}</p>
          </li>
        ))}
      </ol>
      {allowed ? (
        <form className="live-write" onSubmit={(event) => { event.preventDefault(); if (text.trim()) engine.say(text); setText(""); }}>
          <input value={text} maxLength={1000} placeholder="Write to everyone" aria-label="Message" autoComplete="off" onChange={(event) => setText(event.target.value)} />
          <button type="submit" className="live-icon accent" aria-label="Send" disabled={!text.trim()}><SendHorizontal aria-hidden="true" /></button>
        </form>
      ) : <p className="live-hint">The host has switched chat off for students.</p>}
    </Panel>
  );
}

const RIGHTS: { key: Right; label: string; one: string }[] = [
  { key: "mic", label: "Microphone", one: "speak" }, { key: "cam", label: "Camera", one: "use the camera" },
  { key: "screen", label: "Share a screen", one: "share a screen" }, { key: "chat", label: "Chat", one: "chat" },
];

function PersonRow({ person, engine, state, pinned, onPin }: { person: Person; engine: MeetingEngine; state: MeetingState; pinned: string | null; onPin: (key: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const host = Boolean(state.ticket?.host);
  const you = person.id === state.you;
  const room = state.room!;
  const key = `${person.id}/cam`;
  const act = (run: () => void) => () => { run(); setOpen(false); };
  return (
    <li>
      <div className="live-person">
        <span className="live-face small" aria-hidden="true">{initials(person.name)}</span>
        <span className="grow"><b>{person.name}{you ? " (you)" : ""}</b>{person.host ? <small>Host</small> : null}</span>
        {person.hand ? <Hand className="raised" aria-label="Hand raised" /> : null}
        {person.tracks.screen ? <MonitorUp aria-label="Sharing a screen" /> : null}
        {person.mic ? <Mic aria-label="Microphone on" /> : <MicOff className="dim" aria-label="Microphone off" />}
        {!you || host ? <button type="button" className="live-icon" aria-expanded={open} aria-label={`Options for ${person.name}`} onClick={() => setOpen(!open)}><MoreVertical aria-hidden="true" /></button> : null}
      </div>
      {open ? (
        <div className="live-options">
          {!you && person.tracks.cam ? <button type="button" onClick={act(() => onPin(pinned === key ? null : key))}><Pin aria-hidden="true" />{pinned === key ? "Stop showing large" : "Show large for me"}</button> : null}
          {host ? <button type="button" onClick={act(() => engine.host({ do: "spotlight", id: room.spotlight === person.id ? null : person.id }))}><Star aria-hidden="true" />{room.spotlight === person.id ? "End spotlight" : "Spotlight for everyone"}</button> : null}
          {host && person.hand ? <button type="button" onClick={act(() => engine.host({ do: "lower", id: person.id }))}><Hand aria-hidden="true" />Lower hand</button> : null}
          {host && !person.host ? (
            <>
              {person.mic ? <button type="button" onClick={act(() => engine.host({ do: "mute", id: person.id }))}><MicOff aria-hidden="true" />Mute</button> : null}
              {RIGHTS.map(({ key: right, one }) => {
                const on = mayUse(room, person, right);
                const Icon = right === "mic" ? Mic : right === "cam" ? Camera : right === "screen" ? MonitorUp : MessageSquare;
                return <button key={right} type="button" onClick={act(() => engine.host({ do: "allow", right, on: !on, id: person.id }))}><Icon aria-hidden="true" />{on ? `Don't let them ${one}` : `Let them ${one}`}</button>;
              })}
              <button type="button" className="danger" onClick={act(() => engine.host({ do: "remove", id: person.id }))}><UserMinus aria-hidden="true" />Remove from class</button>
            </>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function PeoplePanel({ engine, state, pinned, onPin, onClose, invite }: {
  engine: MeetingEngine; state: MeetingState; pinned: string | null; onPin: (key: string | null) => void; onClose: () => void; invite?: React.ReactNode;
}) {
  const host = Boolean(state.ticket?.host);
  const room = state.room!;
  const waiting = state.people.filter((p) => p.waiting);
  const here = state.people.filter((p) => !p.waiting);
  // Raised hands first, in the order they went up.
  const order = [...here].sort((a, b) => (a.hand || Infinity) - (b.hand || Infinity) || Number(b.host) - Number(a.host));
  return (
    <Panel title="People" onClose={onClose}>
      <div className="live-scroll">
        {host && invite ? <div className="live-block">{invite}</div> : null}
        {waiting.length ? (
          <div className="live-block">
            <h3>Waiting ({waiting.length})</h3>
            <Waiting engine={engine} people={waiting} />
          </div>
        ) : null}
        {host ? (
          <div className="live-block">
            <h3>All students may</h3>
            <div className="live-switches">
              {RIGHTS.map(({ key, label }) => <button key={key} type="button" aria-pressed={room.may[key]} onClick={() => engine.host({ do: "allow", right: key, on: !room.may[key] })}>{label}</button>)}
            </div>
            <div className="live-row">
              <button type="button" className="live-button" onClick={() => engine.host({ do: "mute", id: "all" })}><MicOff aria-hidden="true" />Mute all students</button>
              <button type="button" className="live-button" aria-pressed={room.locked} onClick={() => engine.host({ do: "lock", on: !room.locked })}>{room.locked ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}{room.locked ? "Unlock the class" : "Lock the class"}</button>
              {here.some((p) => p.hand) ? <button type="button" className="live-button" onClick={() => engine.host({ do: "lower", id: "all" })}><Hand aria-hidden="true" />Lower all hands</button> : null}
            </div>
            {room.locked ? <p className="live-hint">Nobody new can come in.</p> : null}
          </div>
        ) : null}
        <div className="live-block">
          <h3>In the class ({here.length})</h3>
          <ul>{order.map((person) => <PersonRow key={person.id} person={person} engine={engine} state={state} pinned={pinned} onPin={onPin} />)}</ul>
        </div>
      </div>
    </Panel>
  );
}

/** People at the door, with a button to let each of them in. */
export function Waiting({ engine, people }: { engine: MeetingEngine; people: Person[] }) {
  return (
    <>
      <ul>
        {people.slice(0, 30).map((person) => (
          <li key={person.id} className="live-person">
            <span className="grow"><b>{person.name}</b></span>
            <button type="button" className="live-button" onClick={() => engine.host({ do: "deny", id: person.id })}>Refuse</button>
            <button type="button" className="live-button accent" onClick={() => engine.host({ do: "admit", id: person.id })}>Admit</button>
          </li>
        ))}
      </ul>
      {people.length > 1 ? <button type="button" className="live-button accent" onClick={() => engine.host({ do: "admit", id: "all" })}>Admit all {people.length}</button> : null}
    </>
  );
}

/** Which microphone and camera to use. */
export function Devices({ engine, music }: { engine: MeetingEngine; music: boolean }) {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const read = () => void navigator.mediaDevices?.enumerateDevices().then(setList, () => undefined);
    read();
    navigator.mediaDevices?.addEventListener("devicechange", read);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", read);
  }, []);
  const [mic, setMic] = useState("");
  const [cam, setCam] = useState("");
  // Names are empty until the person has allowed the device once.
  const mics = list.filter((d) => d.kind === "audioinput" && d.label && d.deviceId);
  const cams = list.filter((d) => d.kind === "videoinput" && d.label && d.deviceId);
  return (
    <div className="live-devices">
      {mics.length > 1 ? <label>Microphone<select value={mic} onChange={(e) => { setMic(e.target.value); void engine.useDevice("mic", e.target.value); }}>{mics.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label> : null}
      {cams.length > 1 ? <label>Camera<select value={cam} onChange={(e) => { setCam(e.target.value); void engine.useDevice("cam", e.target.value); }}>{cams.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}</select></label> : null}
      {music ? (
        <label className="live-check"><input type="checkbox" checked={engine.music} onChange={(e) => void engine.setMusic(e.target.checked)} /><span><b>Music mode</b><small>Keeps the song clear when it plays near your microphone. Without it, music is filtered out like noise.</small></span></label>
      ) : null}
    </div>
  );
}
