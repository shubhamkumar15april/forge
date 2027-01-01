"use client";

import React, { useEffect, useRef, useState } from "react";
import { Hand, MicOff, Pin, Star } from "lucide-react";
import { initials } from "@/lib/meetings/layout";
import type { Person } from "@/lib/meetings/types";

export function Video({ track, mirror = false }: { track: MediaStreamTrack; mirror?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = new MediaStream([track]);
    void video.play().catch(() => undefined);
    return () => { video.srcObject = null; };
  }, [track]);
  // The sound comes from `Sound`.
  return <video ref={ref} className={mirror ? "mirror" : undefined} muted playsInline autoPlay disablePictureInPicture />;
}

/** One voice. `onBlocked` runs when the browser waits for a tap before it plays sound. */
export function Sound({ track, onBlocked, retry }: { track: MediaStreamTrack; onBlocked: () => void; retry: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  const blocked = useRef(onBlocked);
  useEffect(() => { blocked.current = onBlocked; });
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.srcObject = new MediaStream([track]);
    return () => { audio.srcObject = null; };
  }, [track]);
  useEffect(() => {
    ref.current?.play().catch((error: unknown) => { if ((error as { name?: string }).name === "NotAllowedError") blocked.current(); });
  }, [track, retry]);
  return <audio ref={ref} autoPlay />;
}

export function Tile({ person, name, track, mirror, screen, speaking, spotlight, pinned, onPin, style }: {
  person: Person; name: string; track: MediaStreamTrack | null; mirror?: boolean; screen?: boolean; speaking: boolean; spotlight?: boolean; pinned?: boolean; onPin?: () => void; style?: React.CSSProperties;
}) {
  const label = screen ? `${name}'s screen` : name;
  // Some seconds pass between asking for a picture and seeing it.
  const coming = !track && Boolean(screen ? person.tracks.screen : person.tracks.cam);
  return (
    <figure className="live-tile" data-speaking={speaking || undefined} style={style} aria-label={label}>
      {track ? <Video track={track} mirror={mirror} /> : <span className={`live-face${coming ? " coming" : ""}`} aria-hidden="true">{initials(name)}</span>}
      <figcaption>
        {!screen && !person.mic ? <MicOff aria-label="Microphone off" /> : null}
        <span>{label}</span>
        {spotlight ? <Star aria-label="In the spotlight" /> : null}
      </figcaption>
      {person.hand && !screen ? <span className="live-hand"><Hand aria-label="Hand raised" /></span> : null}
      {onPin ? <button type="button" className="live-pin" aria-pressed={pinned} aria-label={pinned ? `Stop showing ${label} large` : `Show ${label} large`} onClick={onPin}><Pin aria-hidden="true" /></button> : null}
    </figure>
  );
}

/** The person's own picture before they go in, with a level bar that shows the microphone works. */
export function MicLevel({ track }: { track: MediaStreamTrack | null }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!track) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      setLevel(Math.min(1, Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length) * 6));
    }, 120);
    return () => { clearInterval(timer); void context.close(); };
  }, [track]);
  return <span className="live-level" aria-hidden="true"><i style={{ scale: `${track ? level : 0} 1` }} /></span>;
}
