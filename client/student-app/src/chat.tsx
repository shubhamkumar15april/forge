import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, FileText, Image, MessagesSquare, Play, Send, Video, X } from "lucide-react";
import { CHAT_FILE_TYPES, putFile, textParts, type ChatUpload } from "@/lib/chat/files";
import { socketUrl, type History } from "@/lib/chat/room";
import type { ChatMessage, ChatTicket } from "@/lib/chat/types";
import { useRoom } from "@/lib/chat/use-room";
import { CHAT_MEDIA, groupRules, type AppPersonal, type AppSettings, type ChatMedia } from "@/lib/student-app/config";
import { fileSize } from "@/lib/media/plan";
import { Attachment, type Sent } from "./attach";
import { Empty, EmptyScreen, initials, Picture } from "./components";
import { api } from "./lib/api";
import { db } from "./lib/db";
import { keepChatFiles } from "./lib/files";
import { isPreview } from "./lib/mode";
import { hrefFor } from "./lib/route";
import type { ScreenProps } from "./screens";

/*
 * Group chat. Messages arrive over a socket while a group is open and are kept on
 * the phone, so they can be read offline. The App designer's preview shows a marked example.
 */

const MEDIA_ICONS = { pictures: Image, videos: Video, files: FileText } as const;
const ACCEPT = { pictures: "image/*", videos: "video/*,.mkv", files: "application/pdf,.pdf" } as const;

interface Group { id: string; name: string; note: string }
export function groupsFor(settings: AppSettings, me: AppPersonal, academy: string): Group[] {
  return [
    ...(settings.extras.chat.academyGroup ? [{ id: "academy", name: academy, note: "Everyone at the academy" }] : []),
    ...me.chats.map((chat) => {
      const batch = me.batches.find((b) => b.id === chat.id);
      return { id: chat.id, name: chat.name, note: !batch ? "Group" : batch.instructor ? `Batch with ${batch.instructor}` : "Batch group" };
    }),
  ];
}

export function Chats({ data, me, content }: ScreenProps) {
  const groups = groupsFor(content.settings, me, data.brand?.name ?? "Academy");
  if (!groups.length) return <EmptyScreen icon={MessagesSquare} title="No groups yet">You join a group when the front desk adds you to a batch.</EmptyScreen>;
  return (
    <div className="card" style={{ paddingBlock: 4 }}>
      {groups.map((g) => (
        <a key={g.id} className="chat-row" href={hrefFor("chat", g.id)}>
          <span className="face" aria-hidden="true">{initials(g.name)}</span>
          <span className="row-main"><b>{g.name}</b><small>{g.note}</small></span>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

/** "Students can send messages and links here." */
export function rulesText(rules: Record<ChatMedia, boolean>): string {
  const allowed = CHAT_MEDIA.filter((m) => rules[m.key]).map((m) => m.label.toLowerCase());
  if (!allowed.length) return "Only the academy can send messages here.";
  const last = allowed.pop()!;
  return `Students can send ${allowed.length ? `${allowed.join(", ")} and ${last}` : last} here.`;
}

const clock = (at: number, zone: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: zone }).format(at);
const dayLabel = (at: number, zone: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: zone }).format(at);

const Body = ({ text }: { text: string }) => textParts(text).map((part, i) => part.href
  ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>
  : part.text);

/** Videos and documents stay on the server until tapped. */
function Attached({ message }: { message: ChatMessage }) {
  const media = message.media!;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const link = async () => (await api<{ url: string }>("GET", `/chat/files/${media.ref.slice(5)}?link=1`)).url;
  if (media.kind === "picture") return <div className="chat-picture"><Picture source={media.ref} alt={`Photo from ${message.name}`} /></div>;
  const open = async () => {
    setError(null);
    try {
      const found = await link();
      if (media.kind === "video") setUrl(found);
      else window.open(found, "_blank", "noopener");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not open the file.");
    }
  };
  if (url) return <video className="chat-video" src={url} controls autoPlay playsInline />;
  const Icon = media.kind === "video" ? Play : FileText;
  return (
    <>
      <button type="button" className="chat-file" onClick={() => void open()}>
        <Icon size={20} aria-hidden="true" />
        <span>{media.kind === "video" ? "Play video" : media.name ?? "Document"}{media.bytes ? <small>{fileSize(media.bytes)}</small> : null}</span>
      </button>
      {error ? <small role="alert">{error}</small> : null}
    </>
  );
}

export function ChatThread(props: ScreenProps & { id: string }) {
  const { data, me, content, id } = props;
  const group = groupsFor(content.settings, me, data.brand?.name ?? "Academy").find((g) => g.id === id);
  if (!group) return <Empty>You are not in this group.</Empty>;
  return isPreview() ? <ExampleThread {...props} /> : <LiveThread {...props} />;
}

function LiveThread({ me, content, id }: ScreenProps & { id: string }) {
  const storageKey = `chat:${me.student.id}:${id}`;
  const room = useRoom(storageKey, {
    url: socketUrl(__API_ORIGIN__ || window.location.origin),
    ticket: () => api<ChatTicket>("POST", `/app/chat/${encodeURIComponent(id)}/ticket`),
    load: () => db.get<History>("state", storageKey),
    onHistory: (history) => {
      void db.set("state", storageKey, history).catch(() => undefined);
      void keepChatFiles(id, history.messages.flatMap((m) => (m.media ? [m.media.ref] : []))).catch(() => undefined);
    },
  });
  const rules = room.rules ?? groupRules(content.settings.extras.chat, id);
  const zone = me.branch.timeZone;
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = room.messages.length + room.pending.length;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [count]);

  if (room.status === "removed") return <Empty>{room.problem ?? "You are not in this group."}</Empty>;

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
      setError("This kind of file can't be sent. Turn HD off and try again.");
      return;
    }
    setSending(0);
    try {
      const upload = await api<ChatUpload>("POST", `/app/chat/${encodeURIComponent(id)}/files`, { contentType: blob.type, size: blob.size });
      await putFile(upload.uploadUrl, upload.contentType, blob, setSending);
      room.send("", { ref: upload.ref, kind: upload.kind, bytes: blob.size, ...(name ? { name } : {}) });
      setFile(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The file could not be sent.");
    } finally {
      setSending(null);
    }
  };
  const choose = (chosen: File | null) => {
    setError(null);
    if (!chosen) return;
    // Documents go as they are; photos and videos are shrunk on the phone first.
    if (chosen.type === "application/pdf") void sendFile(chosen, chosen.name);
    else setFile(chosen);
  };
  const problem = error ?? room.problem;

  return (
    <>
      <p className="chat-note">{rulesText(rules)}{room.status === "offline" ? <b> You&rsquo;re offline.</b> : room.status === "connecting" ? " Connecting…" : null}</p>
      <div className="thread" role="log" aria-label="Messages">
        {!room.messages.length && !room.pending.length && room.status === "live" ? <Empty>No messages yet.</Empty> : null}
        {room.messages.map((m, i) => {
          const day = dayLabel(m.at, zone);
          return (
            <div key={m.seq} className="bubble-row">
              {i === 0 || dayLabel(room.messages[i - 1]!.at, zone) !== day ? <p className="chat-day">{day}</p> : null}
              <div className={`bubble${m.own ? " own" : ""}`}>
                {m.own ? null : <b>{m.name}{m.staff ? <em> Academy</em> : null}</b>}
                {m.deleted ? <i>Message removed</i> : <>{m.media ? <Attached message={m} /> : null}{m.text ? <span className="chat-text"><Body text={m.text} /></span> : null}</>}
                <time>{clock(m.at, zone)}</time>
              </div>
            </div>
          );
        })}
        {room.pending.map((m) => (
          <div key={m.id} className="bubble-row">
            <div className="bubble own">
              {m.media ? <i>{m.media.kind === "picture" ? "Photo" : m.media.kind === "video" ? "Video" : m.media.name ?? "Document"}</i> : null}
              {m.text ? <span className="chat-text">{m.text}</span> : null}
              <time>Sending…</time>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {/* Stays at the bottom of the screen: the chosen file above the message box. */}
      <div className="dock">
        {problem ? (
          <p className="alert bad chat-alert" role="alert"><span>{problem}</span>
            <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => { setError(null); room.dismiss(); }}><X size={18} aria-hidden="true" /></button></p>
        ) : null}
        {sending !== null ? <p className="chat-note" role="status">Sending file… {Math.round(sending * 100)}%</p> : null}
        {file ? (
          <Attachment key={`${file.name}.${file.size}.${file.lastModified}`} file={file} onCancel={() => setFile(null)}
            onSend={(sent: Sent) => { if (sending === null) void sendFile(sent.blob); }} />
        ) : null}
        {rules.text || rules.links || rules.pictures || rules.videos || rules.files ? (
          <form className="composer" onSubmit={submit}>
            {(["pictures", "videos", "files"] as const).filter((key) => rules[key]).map((key) => {
              const Icon = MEDIA_ICONS[key];
              const label = `Send ${CHAT_MEDIA.find((m) => m.key === key)!.label.toLowerCase()}`;
              return (
                <label key={key} className="icon-button">
                  <Icon size={22} aria-hidden="true" />
                  <input type="file" className="sr-only" aria-label={label} accept={ACCEPT[key]} disabled={sending !== null}
                    onChange={(e) => { choose(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
              );
            })}
            {rules.text || rules.links ? (
              <>
                <input aria-label="Message" placeholder={!rules.text ? "Paste a link" : rules.links ? "Message or link" : "Message"} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
                <button className="icon-button send" aria-label="Send" disabled={!text.trim()}><Send size={20} aria-hidden="true" /></button>
              </>
            ) : null}
          </form>
        ) : null}
      </div>
    </>
  );
}

interface Example { from: string | null; text: string; at: string; media?: "pictures" | "videos"; sent?: Sent }
const SAMPLE: Example[] = [
  { from: "Meera Nair", text: "Lovely energy today! Please practise the last two counts slowly at home.", at: "6:42 pm" },
  { from: "Meera Nair", text: "Here is the full sequence.", at: "6:44 pm", media: "videos" },
  { from: "Kabir S.", text: "Thank you ma'am. Do we wear the red dupatta on Saturday?", at: "7:10 pm" },
  { from: "Meera Nair", text: "Yes, red. Reach by 5 pm.", at: "7:12 pm" },
];

/** What staff see in the App designer: the look of a group, with nothing sent. */
function ExampleThread({ content, id }: ScreenProps & { id: string }) {
  const [own, setOwn] = useState<Example[]>([]);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const rules = groupRules(content.settings.extras.chat, id);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setOwn([...own, { from: null, text: text.trim(), at: "now" }]);
    setText("");
  };
  return (
    <>
      <p className="chat-note"><b>Example messages.</b> {rulesText(rules)}</p>
      <div className="thread">
        {[...SAMPLE, ...own].map((m, i) => (
          <div key={i} className={`bubble${m.from ? "" : " own"}`}>
            {m.from ? <b>{m.from}</b> : null}
            {m.media ? <div className="thumb bg-ocean">{m.sent?.picture ? <img src={m.sent.picture} alt="" /> : null}{m.media === "videos" ? <span><Play size={20} aria-hidden="true" /></span> : null}</div> : null}
            {m.sent ? <small>{m.sent.size}</small> : null}
            {m.text}<time>{m.at}</time>
          </div>
        ))}
      </div>
      <div className="dock">
        {file ? (
          <Attachment key={`${file.name}.${file.size}.${file.lastModified}`} file={file} onCancel={() => setFile(null)}
            onSend={(sent) => { setOwn([...own, { from: null, text: "", at: "now", media: sent.kind === "video" ? "videos" : "pictures", sent }]); setFile(null); }} />
        ) : null}
        {rules.text || rules.links || rules.pictures || rules.videos ? (
          <form className="composer" onSubmit={send}>
            {(["pictures", "videos"] as const).filter((key) => rules[key]).map((key) => {
              const Icon = MEDIA_ICONS[key];
              const label = `Send ${CHAT_MEDIA.find((m) => m.key === key)!.label.toLowerCase()}`;
              return (
                <label key={key} className="icon-button">
                  <Icon size={22} aria-hidden="true" />
                  <input type="file" className="sr-only" aria-label={label} accept={ACCEPT[key]} onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
              );
            })}
            {rules.files ? <button type="button" className="icon-button" disabled aria-label="Send documents"><FileText size={22} aria-hidden="true" /></button> : null}
            <input aria-label="Message" disabled={!(rules.text || rules.links)} placeholder={rules.links ? "Message or link" : "Message"} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="icon-button send" aria-label="Send"><Send size={20} aria-hidden="true" /></button>
          </form>
        ) : null}
      </div>
    </>
  );
}
