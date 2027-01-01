import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "./lib/api";

/** Plays a video the academy uploaded. It streams, so it needs the internet. */
export function Player({ title, source, onClose }: { title: string; source: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    api<{ url: string }>("GET", `/app/${source}?link=1`).then(
      (answer) => { if (active) setUrl(answer.url); },
      (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "The video could not be opened."); },
    );
    return () => { active = false; };
  }, [source]);
  return (
    <dialog ref={dialog} className="player" aria-label={title} onClose={onClose}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close video" onClick={() => dialog.current?.close()}><X size={24} aria-hidden="true" /></button>
      </header>
      {error ? <p role="alert">{error}</p>
        : url ? <video src={url} controls autoPlay playsInline onError={() => setError("This video could not be played. Check your connection and try again.")} />
          : <p role="status">Opening the video…</p>}
    </dialog>
  );
}
