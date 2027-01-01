"use client";

import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, Paperclip, Play, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChatApi } from "@/lib/chat/admin-api";
import { CHAT_FILE_TYPES, textParts } from "@/lib/chat/files";
import { socketUrl } from "@/lib/chat/room";
import type { ChatMessage } from "@/lib/chat/types";
import { useRoom } from "@/lib/chat/use-room";
import { fileSize, savedText } from "@/lib/media/plan";
import { usePrepared } from "@/lib/media/use-prepare";

/*
 * One group's messages for staff. Nothing is kept on the computer: desk PCs are
 * shared, so history is read again each time a group is opened.
 */

const clock = (at: number) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const inputClass = "min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] px-3 text-sm";

function Bubble({ own, children }: { own: boolean; children: React.ReactNode }) {
  return <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words ${own ? "self-end bg-[var(--color-accent-soft)]" : "self-start bg-[var(--color-bg-subtle)]"}`}>{children}</div>;
}

const Text = ({ text }: { text: string }) => (
  <p className="whitespace-pre-wrap">{textParts(text).map((part, i) => part.href
    ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="underline">{part.text}</a>
    : part.text)}</p>
);

function Attached({ api, message }: { api: ChatApi; message: ChatMessage }) {
  const media = message.media!;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (media.kind !== "picture") return;
    let active = true;
    let made: string | null = null;
    api.fileBlob(media.ref).then((blob) => {
      if (!active) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }, () => active && setError("The picture could not be loaded."));
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [api, media.kind, media.ref]);

  const open = async () => {
    setError(null);
    try {
      const link = await api.fileLink(media.ref);
      if (media.kind === "video") setUrl(link);
      else window.open(link, "_blank", "noopener");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not open the file.");
    }
  };
  if (error) return <p role="alert" className="text-xs">{error}</p>;
  // eslint-disable-next-line @next/next/no-img-element -- an object URL for a private file
  if (media.kind === "picture") return url ? <img src={url} alt={`Photo from ${message.name}`} className="my-1 max-h-72 rounded-lg" /> : <p className="text-xs">Loading photo…</p>;
  if (media.kind === "video" && url) return <video src={url} controls autoPlay playsInline className="my-1 max-h-72 rounded-lg" />;
  const Icon = media.kind === "video" ? Play : FileText;
  return (
    <button type="button" onClick={() => void open()} className="my-1 flex min-h-11 items-center gap-2 rounded-lg border border-[var(--color-border)] px-3 text-left">
      <Icon className="size-4" aria-hidden="true" />
      <span>{media.kind === "video" ? "Play video" : media.name ?? "Document"}{media.bytes ? <span className="block text-xs text-[var(--color-text-secondary)]">{fileSize(media.bytes)}</span> : null}</span>
    </button>
  );
}

/** A chosen photo or video, shrunk on this computer before it goes. HD sends the original. */
function Chosen({ file, busy, onSend, onCancel }: { file: File; busy: boolean; onSend: (blob: Blob) => void; onCancel: () => void }) {
  const [hd, setHd] = useState(false);
  const { ready, progress, error } = usePrepared(file, hd);
  return (
    <div role="group" aria-label="Attachment" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-border)] p-2 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{file.name}</span>
        <span role="status" className="block text-xs text-[var(--color-text-secondary)]">
          {error ?? (ready ? (hd ? `HD, ${fileSize(ready.blob.size)}` : savedText(ready.originalBytes, ready.blob.size)) : hd ? "Reading…" : `Shrinking${progress ? ` ${Math.round(progress * 100)}%` : "…"}`)}
        </span>
      </span>
      <label className="flex min-h-11 items-center gap-1 text-xs font-semibold"><input type="checkbox" checked={hd} onChange={(e) => setHd(e.target.checked)} />HD</label>
      <Button type="button" size="sm" disabled={!ready} loading={busy} onClick={() => ready && onSend(ready.blob)}>Send file</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Remove</Button>
    </div>
  );
}

export function LiveThread({ api, groupId }: { api: ChatApi; groupId: string }) {
  const room = useRoom(groupId, { url: socketUrl(window.location.origin), ticket: () => api.ticket(groupId) });
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const count = room.messages.length + room.pending.length;
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [count]);

  if (room.status === "removed") return <p role="alert" className="text-sm">{room.problem ?? "You can't open this group."}</p>;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setError(null);
    room.send(text);
    setText("");
  };
  const sendFile = async (blob: Blob, name?: string) => {
    setError(null);
    if (!CHAT_FILE_TYPES.includes(blob.type)) {
      setError("This kind of file can't be sent. Untick HD and try again.");
      return;
    }
    setSending(0);
    try {
      const upload = await api.upload(groupId, blob, setSending);
      room.send("", { ref: upload.ref, kind: upload.kind, bytes: blob.size, ...(name ? { name } : {}) });
      setFile(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The file could not be sent.");
    } finally {
      setSending(null);
    }
  };
  const remove = async (seq: number) => {
    setError(null);
    try {
      await api.removeMessage(groupId, seq);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The message could not be deleted.");
    } finally {
      setDeleting(null);
    }
  };
  const problem = error ?? room.problem;

  return (
    <>
      {room.status !== "live" ? <p role="status" className="text-xs text-[var(--color-text-secondary)]">{room.status === "offline" ? "Connection lost. Trying again…" : "Connecting…"}</p> : null}
      <div ref={list} role="log" aria-label="Messages" className="flex max-h-[55vh] min-h-40 flex-1 flex-col gap-2 overflow-y-auto">
        {!count && room.status === "live" ? <p className="text-sm text-[var(--color-text-secondary)]">No messages yet. Say hello to the group.</p> : null}
        {room.messages.map((m) => (
          <Bubble key={m.seq} own={m.own}>
            <div className="flex items-center justify-between gap-3 text-xs text-[var(--color-text-secondary)]">
              <span><strong className="text-[var(--color-text-primary)]">{m.own ? "You" : m.name}</strong>{m.staff ? " · Staff" : ""} · {clock(m.at)}</span>
              {room.moderator && !m.deleted ? (
                deleting === m.seq
                  ? <button type="button" className="min-h-8 font-semibold text-[var(--color-danger-text)]" onClick={() => void remove(m.seq)}>Delete for everyone?</button>
                  : <button type="button" className="min-h-8 px-1" aria-label={`Delete message from ${m.name}`} onClick={() => setDeleting(m.seq)}><Trash2 className="size-3.5" aria-hidden="true" /></button>
              ) : null}
            </div>
            {m.deleted ? <p className="italic">Message removed</p> : <>{m.media ? <Attached api={api} message={m} /> : null}{m.text ? <Text text={m.text} /> : null}</>}
          </Bubble>
        ))}
        {room.pending.map((m) => (
          <Bubble key={m.id} own>
            <p className="whitespace-pre-wrap">{m.text || "File"}</p>
            <p className="text-xs text-[var(--color-text-secondary)]">Sending…</p>
          </Bubble>
        ))}
      </div>
      {problem ? (
        <p role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-[var(--color-danger-bg)] p-2 text-sm text-[var(--color-danger-text)]">
          {problem}<button type="button" className="min-h-8 font-semibold underline" onClick={() => { setError(null); room.dismiss(); }}>Dismiss</button>
        </p>
      ) : null}
      {sending !== null ? <p role="status" className="text-xs">Sending file… {Math.round(sending * 100)}%</p> : null}
      {file ? <Chosen key={`${file.name}.${file.size}.${file.lastModified}`} file={file} busy={sending !== null} onSend={(blob) => void sendFile(blob)} onCancel={() => setFile(null)} /> : null}
      <form className="flex items-center gap-2" onSubmit={submit}>
        <label className="flex size-11 cursor-pointer items-center justify-center rounded-lg border border-[var(--color-border)] focus-within:ring-2">
          <Paperclip className="size-4" aria-hidden="true" />
          <input type="file" className="sr-only" aria-label="Send a photo, video or PDF" accept="image/*,video/*,.mkv,application/pdf" disabled={sending !== null}
            onChange={(e) => {
              const chosen = e.target.files?.[0] ?? null;
              e.target.value = "";
              setError(null);
              if (chosen?.type === "application/pdf") void sendFile(chosen, chosen.name);
              else setFile(chosen);
            }} />
        </label>
        <input aria-label="Message" placeholder="Message the group" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
        <Button type="submit" disabled={!text.trim()}><Send className="size-4" aria-hidden="true" /> Send</Button>
      </form>
    </>
  );
}

/** Demo mode has no chat server: messages stay in this tab. */
export function DemoThread() {
  const [messages, setMessages] = useState<string[]>([]);
  const [text, setText] = useState("");
  return (
    <>
      <p className="text-xs text-[var(--color-text-secondary)]">Demo: messages stay in this browser tab and reach nobody.</p>
      <div role="log" aria-label="Messages" className="flex min-h-40 flex-1 flex-col gap-2">
        {messages.map((message, i) => <Bubble key={i} own><Text text={message} /></Bubble>)}
      </div>
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) setMessages([...messages, text.trim()]); setText(""); }}>
        <input aria-label="Message" placeholder="Message the group" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
        <Button type="submit" disabled={!text.trim()}><Send className="size-4" aria-hidden="true" /> Send</Button>
      </form>
    </>
  );
}
