import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { fileSize, savedText, type MediaKind } from "@/lib/media/plan";
import { usePrepared } from "@/lib/media/use-prepare";

/** What was chosen, ready to go: a picture or a video's still, and the size it now is. */
export interface Sent { kind: MediaKind; blob: Blob; picture: string | null; size: string }

/**
 * A chosen photo or video before it is sent: shrunk on this phone, with HD to
 * send the original instead. HD starts off every time, as in WhatsApp.
 */
export function Attachment({ file, onSend, onCancel }: { file: File; onSend: (sent: Sent) => void; onCancel: () => void }) {
  const [hd, setHd] = useState(false);
  const { ready, progress, error } = usePrepared(file, hd);
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    const blob = ready ? (ready.kind === "picture" ? ready.blob : ready.poster) : null;
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // The address is made and freed with the file it points to.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPicture(url);
    return () => setPicture(null);
  }, [ready]);
  const size = !ready ? "" : hd ? `HD, ${fileSize(ready.blob.size)}` : savedText(ready.originalBytes, ready.blob.size);
  return (
    <div className="attach card" role="group" aria-label="Attachment">
      {picture ? <img src={picture} alt="" /> : null}
      <div className="attach-main">
        <b>{file.name}</b>
        {error ? <small role="alert">{error}</small>
          : ready ? <small role="status">{size}</small>
            : <><progress aria-label="Shrinking" max={1} value={progress || undefined} /><small>{hd ? "Reading…" : `Shrinking${progress ? ` ${Math.round(progress * 100)}%` : "…"}`}</small></>}
      </div>
      <button type="button" className="hd" aria-pressed={hd} onClick={() => setHd(!hd)}>HD</button>
      <button type="button" className="text-button" disabled={!ready} onClick={() => ready && onSend({ kind: ready.kind, blob: ready.blob, picture, size })}>Send</button>
      <button type="button" className="icon-button" aria-label="Remove attachment" onClick={onCancel}><X size={20} aria-hidden="true" /></button>
    </div>
  );
}
