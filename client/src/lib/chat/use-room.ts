"use client";

import { useEffect, useRef, useState } from "react";
import { openRoom, type History, type Room, type RoomOptions, type RoomState } from "./room";

type Options = Omit<RoomOptions, "onChange" | "history"> & { load?: () => Promise<History | null | undefined> };

const EMPTY: RoomState = { status: "connecting", messages: [], pending: [], rules: null, moderator: false, problem: null };

/** Keeps one group open while the screen showing it is, and reconnects when the phone wakes. */
export function useRoom(key: string, options: Options) {
  const [held, setHeld] = useState<{ key: string; state: RoomState } | null>(null);
  const room = useRef<Room | null>(null);
  const latest = useRef(options);
  useEffect(() => { latest.current = options; });
  useEffect(() => {
    let active = true;
    let opened: Room | null = null;
    const start = async () => {
      const history = await latest.current.load?.().catch(() => null);
      if (!active) return;
      const { url, ticket, onHistory, Socket } = latest.current;
      opened = openRoom({ url, ticket, onHistory, Socket, history, onChange: (state) => setHeld({ key, state }) });
      room.current = opened;
    };
    void start();
    const wake = () => { if (document.visibilityState === "visible") room.current?.wake(); };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      active = false;
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      opened?.close();
      room.current = null;
    };
  }, [key]);
  return {
    // Never another group's messages, not even for a moment.
    ...(held?.key === key ? held.state : EMPTY),
    send: (...args: Parameters<Room["send"]>) => room.current?.send(...args),
    dismiss: () => room.current?.dismiss(),
  };
}
