import type { ChatFile, ChatMessage, ChatRules, ChatTicket } from "./types";

/**
 * One open chat group: connects with a ticket, keeps the messages in order, resends what
 * did not get through and reconnects after a drop. Nothing polls; the socket pushes.
 */
export type RoomStatus = "connecting" | "live" | "offline" | "removed";
export interface Outgoing { id: string; text: string; media: ChatFile | null }
export interface RoomState {
  status: RoomStatus;
  messages: ChatMessage[];
  /** Sent but not yet confirmed. */
  pending: Outgoing[];
  rules: ChatRules | null;
  moderator: boolean;
  /** Why the last message was turned away, or why the chat can't open. */
  problem: string | null;
}
export interface History { rev: number; messages: ChatMessage[] }

export interface RoomOptions {
  /** A fresh ticket from the API. */
  ticket: () => Promise<ChatTicket>;
  /** Such as `wss://academy.example/chat-socket`. */
  url: string;
  /** What this device saved last time. */
  history?: History | null;
  onChange: (state: RoomState) => void;
  onHistory?: (history: History) => void;
  Socket?: typeof WebSocket;
}

/** An API error as either app reports it. */
interface Problemish { status?: number; message: string }

/** The newest messages a device keeps. */
export const KEPT = 200;
const PING_MS = 45_000;
const MAX_WAIT_MS = 30_000;

export function socketUrl(origin: string): string {
  return `${origin.replace(/^http/, "ws")}/chat-socket`;
}

export function newMessageId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

export function openRoom(options: RoomOptions) {
  const Socket = options.Socket ?? WebSocket;
  let state: RoomState = { status: "connecting", messages: options.history?.messages ?? [], pending: [], rules: null, moderator: false, problem: null };
  let rev = options.history?.rev ?? 0;
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;

  const set = (patch: Partial<RoomState>) => {
    if (closed) return;
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const transmit = (value: unknown) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify(value));
  };

  function receive(raw: string) {
    if (raw === "pong") return;
    const data = JSON.parse(raw) as { type: string; items?: ChatMessage[]; reset?: boolean; rev?: number; id?: string; message?: string; rules?: ChatRules };
    if (data.type === "refused") {
      set({ pending: state.pending.filter((p) => p.id !== data.id), problem: data.message ?? "That message was not sent." });
      return;
    }
    if (data.type !== "messages") return;
    const items = data.items ?? [];
    const bySeq = new Map((data.reset ? [] : state.messages).map((m) => [m.seq, m]));
    for (const item of items) bySeq.set(item.seq, item);
    const messages = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-KEPT);
    rev = data.reset ? data.rev ?? 0 : Math.max(rev, data.rev ?? 0);
    const sent = new Set(items.filter((m) => m.own).map((m) => m.id));
    set({ messages, pending: state.pending.filter((p) => !sent.has(p.id)), ...(data.rules ? { rules: data.rules } : {}) });
    options.onHistory?.({ rev, messages });
  }

  async function connect() {
    if (closed) return;
    clearTimeout(retry);
    let ticket: ChatTicket;
    try {
      ticket = await options.ticket();
    } catch (error) {
      const problem = error as Problemish;
      // Not in the group any more, or chat is not set up: trying again will not help.
      if ([403, 404, 409].includes(problem.status ?? 0)) set({ status: "removed", problem: problem.message });
      else later();
      return;
    }
    if (closed) return;
    set({ rules: ticket.rules, moderator: ticket.moderator });
    const next = new Socket(options.url, ["forge.chat", ticket.ticket]);
    socket = next;
    next.onopen = () => {
      attempt = 0;
      set({ status: "live" });
      transmit({ type: "sync", after: rev });
      for (const message of state.pending) transmit({ type: "send", ...message });
      ping = setInterval(() => { if (next.readyState === 1) next.send("ping"); }, PING_MS);
    };
    next.onmessage = (event) => receive(String(event.data));
    next.onclose = (event) => {
      clearInterval(ping);
      if (socket !== next || closed) return;
      socket = null;
      if (event.code === 4003) set({ status: "removed", problem: event.reason });
      // The ticket ran out or the academy changed a rule: ask for a new one at once.
      else if (event.code === 4001) { set({ status: "connecting" }); void connect(); }
      else later();
    };
  }

  function later() {
    set({ status: "offline" });
    retry = setTimeout(() => void connect(), Math.min(MAX_WAIT_MS, 1000 * 2 ** attempt++));
  }

  options.onChange(state);
  void connect();

  return {
    send(text: string, media: ChatFile | null = null) {
      const message = { id: newMessageId(), text: text.trim(), media };
      if (!message.text && !media) return;
      set({ pending: [...state.pending, message], problem: null });
      transmit({ type: "send", ...message });
    },
    /** Try again now, such as when the connection returns. */
    wake() {
      if (!socket && state.status !== "removed") { attempt = 0; void connect(); }
    },
    dismiss: () => set({ problem: null }),
    close() {
      closed = true;
      clearTimeout(retry);
      clearInterval(ping);
      socket?.close(1000);
      socket = null;
    },
  };
}
export type Room = ReturnType<typeof openRoom>;
