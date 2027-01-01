import type { ChatMedia } from "../student-app/config";

/** What the chat server (worker/chat-room.mjs) sends and accepts. Used by the portal and the student app. */
export type ChatFileKind = "picture" | "video" | "file";
export interface ChatFile { ref: string; kind: ChatFileKind; bytes: number; name?: string }
export interface ChatMessage {
  /** Its place in the group; rises by one for each message. */
  seq: number;
  /** Rises whenever a message is added or removed, so a phone can ask for only what changed. */
  rev: number;
  /** Made by the sender, so a message sent twice is stored once. */
  id: string;
  own: boolean;
  name: string;
  staff: boolean;
  text: string;
  media: ChatFile | null;
  at: number;
  deleted: boolean;
}
export type ChatRules = Record<ChatMedia, boolean>;

/** What the API answers when someone opens a group. */
export interface ChatTicket {
  ticket: string;
  group: { id: string; name: string };
  rules: ChatRules;
  /** Staff who may remove anyone's message. */
  moderator: boolean;
}
