// Group chat on Cloudflare Durable Objects: one object per group, with its own SQLite.
//
// Messages never touch Supabase. The API checks who a person is and which group they are in,
// then hands the browser a short-lived signed ticket. The socket is opened with that ticket,
// so sending and reading messages costs no database request.
//
// Plain ESM with no imports: it is bundled into the Worker by wrangler and run as it is by the tests.

export const SOCKET_PATH = "/chat-socket";
export const SOCKET_PROTOCOL = "forge.chat";
const TICKET_PURPOSE = "forge:chat-ticket:v1.";

/** Messages kept per group; older ones are dropped. */
const KEEP_MESSAGES = 5000;
/** How many messages a first visit gets. */
const FIRST_PAGE = 100;
/** More changes than this since the last visit and the app starts again from the newest page. */
const MAX_CHANGES = 200;
const MAX_TEXT = 2000;
const PER_MINUTE = 20;

const LINK = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|org|net|io|co|me|ly|gg|app|xyz|info|biz|be|tv|link)\b(?:\/\S*)?/gi;
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const MEDIA = {
  picture: { rule: "pictures", ext: "webp|jpg|png", off: "Photos are switched off for students in this group." },
  video: { rule: "videos", ext: "mp4|webm", off: "Videos are switched off for students in this group." },
  file: { rule: "files", ext: "pdf", off: "Documents are switched off for students in this group." },
};

function base64urlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
const decodeClaims = (payload) => JSON.parse(new TextDecoder().decode(base64urlToBytes(payload)));

/** The claims of a ticket the API signed, or null when it is forged, garbled or too old. */
export async function readTicket(ticket, secret, now = Date.now(), purpose = TICKET_PURPOSE) {
  try {
    const [payload, signature, extra] = String(ticket).split(".");
    if (!payload || !signature || extra) return null;
    const key = await crypto.subtle.importKey("raw", base64urlToBytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, base64urlToBytes(signature), new TextEncoder().encode(purpose + payload))) return null;
    const claims = decodeClaims(payload);
    return claims.connectBy > now ? claims : null;
  } catch {
    return null;
  }
}

export const roomName = (branchId, groupId) => `${branchId}:${groupId}`;

/** `GET /chat-socket` with the ticket as a second subprotocol, so it stays out of addresses and logs. */
export async function handleChatSocket(request, env) {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });
  const [protocol, ticket] = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((part) => part.trim());
  const claims = protocol === SOCKET_PROTOCOL && env.FORGE_APP_SECRET && env.CHAT ? await readTicket(ticket, env.FORGE_APP_SECRET) : null;
  if (!claims) return new Response("Sign in again to open this chat.", { status: 403 });
  const room = env.CHAT.get(env.CHAT.idFromName(roomName(claims.branch, claims.group)));
  return room.fetch("https://chat/connect", { headers: { upgrade: "websocket", "x-chat-claims": ticket.split(".")[0] } });
}

/** Why this person may not send this, or null. Staff may send everything. */
export function refusal(claims, text, media) {
  if (!text && !media) return "Write a message first.";
  if (text.length > MAX_TEXT) return `Keep messages under ${MAX_TEXT} characters.`;
  if (claims.staff) return null;
  const rules = claims.rules ?? {};
  if (media && !rules[MEDIA[media.kind].rule]) return MEDIA[media.kind].off;
  if (text) {
    const hasLink = text.search(LINK) >= 0;
    if (hasLink && !rules.links) return "Links are switched off for students in this group.";
    // With messages off, only a link on its own gets through.
    if (!rules.text && (!hasLink || text.replace(LINK, "").trim())) return rules.links ? "Only links can be sent here." : "Only the academy can send messages here.";
  }
  return null;
}

/** Only a file uploaded for this group may be shown in it. */
function readMedia(value, claims) {
  if (value == null) return null;
  const kind = Object.hasOwn(MEDIA, value.kind) ? value.kind : null;
  const ref = String(value.ref ?? "");
  if (!kind || !new RegExp(`^chat/${claims.branch}/${claims.group}/[a-f0-9]{32}\\.(?:${MEDIA[kind].ext})$`).test(ref)) return undefined;
  const bytes = Number.isSafeInteger(value.bytes) && value.bytes > 0 ? value.bytes : 0;
  const name = kind === "file" && typeof value.name === "string" ? value.name.trim().slice(0, 100) : "";
  return { kind, ref, bytes, ...(name ? { name } : {}) };
}

export class ChatRoom {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER NOT NULL, id TEXT NOT NULL, sender TEXT NOT NULL, member TEXT,
      name TEXT NOT NULL, full TEXT NOT NULL, staff INTEGER NOT NULL, body TEXT, media TEXT, at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0
    )`);
    this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS messages_once ON messages (sender, id)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS messages_rev ON messages (rev)");
    // Tickets signed before these moments are no longer good: '*' for everyone, else one student.
    this.sql.exec("CREATE TABLE IF NOT EXISTS stale (who TEXT PRIMARY KEY, before INTEGER NOT NULL)");
    // Answered without waking the object, so an open chat that says nothing costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  rows(query, ...values) {
    return this.sql.exec(query, ...values).toArray();
  }

  nextRev() {
    return this.rows("SELECT coalesce(max(rev),0)+1 AS rev FROM messages")[0].rev;
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/connect") return this.connect(request);
    // Only the API reaches these: the Worker forwards nothing but /connect from outside.
    const body = await request.json();
    if (pathname === "/internal/refresh") return Response.json(this.disconnect("*", 4001, "Settings changed."));
    if (pathname === "/internal/remove") return Response.json(this.disconnect(body.member, 4003, "You are no longer in this group."));
    if (pathname === "/internal/delete") return Response.json(this.erase("seq=?", Number(body.seq)));
    if (pathname === "/internal/purge") {
      this.disconnect(body.member, 4003, "You are no longer in this group.");
      const result = this.erase("member=?", String(body.member));
      this.sql.exec("UPDATE messages SET name='Removed student',full='Removed student',member=NULL,sender='removed:'||seq WHERE member=?", String(body.member));
      return Response.json(result);
    }
    return new Response("Not found.", { status: 404 });
  }

  connect(request) {
    const claims = decodeClaims(request.headers.get("x-chat-claims"));
    const stale = this.rows("SELECT max(before) AS before FROM stale WHERE who IN ('*',?)", claims.member ?? "*")[0]?.before;
    if (stale && claims.issuedAt <= stale) return new Response("Ask for a new ticket.", { status: 403 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(claims);
    return new Response(null, { status: 101, webSocket: client, headers: { "sec-websocket-protocol": SOCKET_PROTOCOL } });
  }

  disconnect(who, code, reason) {
    this.sql.exec("INSERT INTO stale (who,before) VALUES (?,?) ON CONFLICT (who) DO UPDATE SET before=excluded.before", String(who), Date.now());
    let closed = 0;
    for (const socket of this.ctx.getWebSockets()) {
      if (who !== "*" && socket.deserializeAttachment()?.member !== who) continue;
      close(socket, code, reason);
      closed += 1;
    }
    return { closed };
  }

  /** Blanks messages and tells open chats. Returns the files they held, for the API to remove. */
  erase(where, value) {
    const found = this.rows(`SELECT seq,media FROM messages WHERE ${where} AND deleted=0`, value);
    if (!found.length) return { deleted: 0, media: [] };
    const rev = this.nextRev();
    this.sql.exec(`UPDATE messages SET deleted=1,body=NULL,media=NULL,rev=? WHERE ${where} AND deleted=0`, rev, value);
    this.broadcast(this.rows("SELECT * FROM messages WHERE rev=?", rev));
    return { deleted: found.length, media: found.flatMap((row) => (row.media ? [JSON.parse(row.media).ref] : [])) };
  }

  async webSocketMessage(socket, raw) {
    const claims = socket.deserializeAttachment();
    if (!claims || claims.until <= Date.now()) return close(socket, 4001, "Ask for a new ticket.");
    let message;
    try {
      if (typeof raw !== "string" || raw.length > 8192) return;
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message?.type === "sync") return this.sync(socket, claims, Number(message.after) || 0);
    if (message?.type === "send") return this.send(socket, claims, message);
  }

  sync(socket, claims, after) {
    let rows = after > 0 ? this.rows("SELECT * FROM messages WHERE rev>? ORDER BY rev LIMIT ?", after, MAX_CHANGES + 1) : [];
    const reset = after <= 0 || rows.length > MAX_CHANGES;
    if (reset) rows = this.rows("SELECT * FROM messages ORDER BY seq DESC LIMIT ?", FIRST_PAGE).reverse();
    reply(socket, { type: "messages", items: rows.map((row) => view(row, claims)), reset, rev: this.nextRev() - 1, rules: claims.rules });
  }

  send(socket, claims, message) {
    const id = String(message.id ?? "");
    if (!CLIENT_ID.test(id)) return;
    // A message sent again after a dropped connection is already here.
    const before = this.rows("SELECT * FROM messages WHERE sender=? AND id=?", claims.user, id)[0];
    if (before) return reply(socket, { type: "messages", items: [view(before, claims)], rev: before.rev });
    const text = typeof message.text === "string" ? message.text.trim() : "";
    const media = readMedia(message.media, claims);
    const now = Date.now();
    let why = media === undefined ? "That file can't be sent here." : refusal(claims, text, media);
    // A document's name is shown in the chat, so it may not smuggle in a link.
    if (!why && !claims.staff && !claims.rules?.links && media?.name && media.name.search(LINK) >= 0) media.name = "Document.pdf";
    if (!why && !claims.staff && this.rows("SELECT count(*) AS n FROM messages WHERE sender=? AND at>?", claims.user, now - 60_000)[0].n >= PER_MINUTE) {
      why = "You're sending very fast. Wait a minute and try again.";
    }
    if (why) return reply(socket, { type: "refused", id, message: why });
    const row = this.rows(
      "INSERT INTO messages (rev,id,sender,member,name,full,staff,body,media,at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING *",
      this.nextRev(), id, claims.user, claims.member ?? null, claims.name, claims.full, claims.staff ? 1 : 0, text || null, media ? JSON.stringify(media) : null, now,
    )[0];
    this.sql.exec("DELETE FROM messages WHERE seq<=?", row.seq - KEEP_MESSAGES);
    this.broadcast([row]);
  }

  broadcast(rows) {
    for (const socket of this.ctx.getWebSockets()) {
      const claims = socket.deserializeAttachment();
      if (!claims || claims.until <= Date.now()) {
        close(socket, 4001, "Ask for a new ticket.");
        continue;
      }
      reply(socket, { type: "messages", items: rows.map((row) => view(row, claims)), rev: rows.at(-1).rev });
    }
  }

  async webSocketClose(socket) {
    close(socket, 1000, "Closed.");
  }
}

/** What one person sees: students see each other by first name and initial, staff see full names. */
function view(row, claims) {
  return {
    seq: row.seq, rev: row.rev, id: row.id, own: row.sender === claims.user, name: claims.staff ? row.full : row.name, staff: Boolean(row.staff),
    text: row.body ?? "", media: row.media ? JSON.parse(row.media) : null, at: row.at, deleted: Boolean(row.deleted),
  };
}

function reply(socket, value) {
  try {
    socket.send(JSON.stringify(value));
  } catch {
    // The other end has gone; its next visit syncs.
  }
}

function close(socket, code, reason) {
  try {
    socket.close(code, reason);
  } catch {
    // Already closed.
  }
}
