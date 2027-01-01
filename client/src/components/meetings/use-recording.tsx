"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Circle, FolderOpen, Square } from "lucide-react";
import { fileSize } from "@/lib/media/plan";
import { mediaKey, type MeetingEngine, type MeetingState } from "@/lib/meetings/engine";
import { canChooseFolder, chooseFolder, mayWrite, newFile, recordingName, savedFolder, type RecordingFolder } from "@/lib/meetings/folder";
import { recordScene, type Tile } from "@/lib/meetings/layout";
import { RECORDING, startRecording, type ActiveRecording } from "@/lib/meetings/recorder";
import { Control, Pop } from "./room";
import { useNow } from "./use-meeting";

type Phase = { name: "idle" } | { name: "starting" } | { name: "recording"; since: number } | { name: "saving" };
const words = (error: unknown) => (error instanceof Error ? error.message : "The recording could not be started.");

/**
 * Recording a class on this computer. It lives in the page and not in the room, so a
 * recording is still finished and saved after the person has left the class.
 */
export function useRecording(title: string) {
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [folder, setFolder] = useState<RecordingFolder | null>(null);
  const [height, setHeight] = useState<720 | 1080>(720);
  const [withStudents, setWithStudents] = useState(false);
  const active = useRef<ActiveRecording | null>(null);
  const live = useRef<{ engine: MeetingEngine; state: MeetingState; withStudents: boolean; talking: string | null } | null>(null);
  const saving = useRef<{ file: string; folder: string | null }>({ file: "", folder: null });

  useEffect(() => { void savedFolder().then((held) => { if (held) setFolder(held); }); }, []);
  const busy = phase.name !== "idle";
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const scene = () => {
    const now = live.current!;
    return recordScene(now.state.room!, now.state.people, now.talking, now.withStudents);
  };
  const start = async (choose: boolean) => {
    const { engine } = live.current!;
    setResult(null);
    try {
      let place = folder;
      if (canChooseFolder() && (choose || !place)) {
        place = await chooseFolder();
        if (!place) return;
        setFolder(place);
        // Choosing another folder is not yet asking to record.
        if (choose) return;
      }
      if (place && !await mayWrite(place, true)) throw new Error("Allow this page to save files in the folder, or choose another one.");
      setPhase({ name: "starting" });
      const name = recordingName(title);
      const file = place ? await newFile(place, name).catch(() => { throw new Error("This folder can't be opened any more. Choose it again."); }) : null;
      saving.current = { file: file?.name ?? `${name}.mp4`, folder: place?.name ?? null };
      const picture = (tile: Tile) => {
        const { state } = live.current!;
        return tile.id === state.you ? (tile.kind === "screen" ? state.screen : state.cam) : state.media.get(mediaKey(tile.id, tile.kind)) ?? null;
      };
      const sounds = () => [
        engine.voice, engine.screenSound,
        ...[...live.current!.state.media].filter(([key]) => key.endsWith("/mic") || key.endsWith("/sound")).map(([, track]) => track),
      ].filter((track): track is MediaStreamTrack => Boolean(track));
      active.current = await startRecording({
        file, height, sources: { scene, picture, sounds },
        onFailure(message) {
          active.current = null;
          setPhase({ name: "idle" });
          setResult({ ok: false, text: message });
          engine.host({ do: "record", on: false });
          engine.notify(message);
        },
      });
      setPhase({ name: "recording", since: Date.now() });
      engine.host({ do: "record", on: true });
    } catch (error) {
      setPhase({ name: "idle" });
      engine.notify(words(error));
    }
  };
  const stop = useCallback(async (left = false) => {
    const recording = active.current;
    if (!recording) return;
    active.current = null;
    setPhase({ name: "saving" });
    live.current?.engine.host({ do: "record", on: false });
    live.current?.engine.watch([], "recording");
    try {
      const blob = await recording.stop();
      if (blob) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = saving.current.file;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
      const text = `Recording saved: ${saving.current.file}, in ${saving.current.folder ? `the folder “${saving.current.folder}”` : "your Downloads folder"} on this computer.`;
      setResult({ ok: true, text });
      // After the class the page says it by itself.
      if (!left) live.current?.engine.notify(text);
    } catch {
      setResult({ ok: false, text: "The end of the recording could not be saved. What was saved before is in the folder." });
    } finally {
      setPhase({ name: "idle" });
    }
  }, []);

  /** The button in the control bar and its small window. */
  const control = (engine: MeetingEngine, state: MeetingState) => (state.ticket?.record ? (
    <RecordControl {...{ engine, state, phase, folder, height, setHeight, withStudents, setWithStudents }}
      bytes={() => active.current?.bytes ?? 0} onStart={() => void start(false)} onChoose={() => void start(true)} onStop={() => void stop()}
      onState={(talking) => { live.current = { engine, state, withStudents, talking }; }} />
  ) : null);
  const after = phase.name === "saving" ? "Saving your recording. Keep this page open." : result?.text ?? null;
  return { control, stop, after, busy };
}

function RecordControl({ engine, state, phase, folder, height, setHeight, withStudents, setWithStudents, bytes, onStart, onChoose, onStop, onState }: {
  engine: MeetingEngine; state: MeetingState; phase: Phase; folder: RecordingFolder | null; height: 720 | 1080; setHeight: (height: 720 | 1080) => void;
  withStudents: boolean; setWithStudents: (on: boolean) => void; bytes: () => number; onStart: () => void; onChoose: () => void; onStop: () => void; onState: (talking: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [talking, setTalking] = useState<string | null>(null);
  if (state.speaking[0] && state.speaking[0] !== talking) setTalking(state.speaking[0]);
  const recording = phase.name === "recording";
  useEffect(() => { onState(talking); });

  // The pictures in the recording may be bigger than on this screen, or not on it at all.
  const { room, people, you } = state;
  const wanted = recording && room ? (() => {
    const { main, side } = recordScene(room, people, talking, withStudents);
    return JSON.stringify([...main.map((t) => ({ t, height: main.length > 1 ? height / 2 : height })), ...side.map((t) => ({ t, height: height / 5 }))]
      .filter(({ t }) => t.id !== you).map(({ t, height: h }) => ({ key: t.key, height: Math.round(h) })));
  })() : "[]";
  useEffect(() => { engine.watch(JSON.parse(wanted) as { key: string; height: number }[], "recording"); }, [engine, wanted]);
  // After a lost connection the room has forgotten that this class is being recorded.
  const missing = recording && state.status === "in" && room?.recording === null;
  useEffect(() => { if (missing) engine.host({ do: "record", on: true }); }, [engine, missing]);

  const other = !recording && room?.recording;
  const close = useCallback(() => setOpen(false), []);
  return (
    <Pop open={open} onClose={close} control={(
      <Control label={recording ? "Recording" : phase.name === "saving" ? "Saving…" : "Record"} on={recording} expanded={open} onClick={() => setOpen(!open)} icon={recording ? Square : Circle} />
    )}>
      <div className="live-record">
        {recording ? (
          <>
            <Progress since={phase.since} bytes={bytes} />
            <p className="live-hint">Saving to “{folder?.name ?? "Downloads"}” on this computer. Keep this tab open; you can use other windows.</p>
            <button type="button" className="live-button danger" onClick={() => { close(); onStop(); }}><Square aria-hidden="true" />Stop and save</button>
          </>
        ) : other ? <p>{other} is already recording this class.</p> : (
          <>
            <h2>Record this class</h2>
            {canChooseFolder() ? (
              <div className="live-folder"><FolderOpen aria-hidden="true" /><span className="grow">{folder ? <><small>Saved in</small><b>{folder.name}</b></> : "Choose where recordings are saved"}</span>{folder ? <button type="button" className="live-button" onClick={onChoose}>Change</button> : null}</div>
            ) : <p className="live-hint">This browser can&apos;t save into a folder you choose, so the file goes to Downloads when you stop. For long classes use Chrome or Edge on a computer.</p>}
            <div className="live-switches" role="group" aria-label="Recording quality">
              {([720, 1080] as const).map((h) => <button key={h} type="button" aria-pressed={height === h} onClick={() => setHeight(h)}>{h === 720 ? "HD" : "Full HD"}, {RECORDING[h].gbPerHour} GB/h</button>)}
            </div>
            <label className="live-check"><input type="checkbox" checked={withStudents} onChange={(e) => setWithStudents(e.target.checked)} /><span><b>Show students too</b><small>Off: only hosts, shared screens and the spotlight. Voices are always recorded.</small></span></label>
            <p className="live-hint">The file stays on this computer and is never uploaded. Everyone sees that you are recording.</p>
            <button type="button" className="live-button accent" disabled={phase.name !== "idle"} onClick={() => { close(); onStart(); }}><Circle aria-hidden="true" />{folder || !canChooseFolder() ? "Start recording" : "Choose a folder and record"}</button>
          </>
        )}
      </div>
    </Pop>
  );
}

function Progress({ since, bytes }: { since: number; bytes: () => number }) {
  const now = useNow();
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const size = bytes();
  return <p role="timer"><b>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</b>{size ? ` · ${fileSize(size)}` : ""}</p>;
}
