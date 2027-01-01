"use client";

import { useEffect, useState } from "react";
import { prepareMedia, type PreparedMedia } from "./compress";

export interface Preparing { ready: PreparedMedia | null; progress: number; error: string | null }

/**
 * Prepares the chosen file, and again whenever HD is switched. Work for an
 * earlier choice is stopped.
 */
export function usePrepared(file: File | null, hd: boolean): Preparing {
  const [state, setState] = useState<Preparing & { file: File | null; hd: boolean }>({ file: null, hd: false, ready: null, progress: 0, error: null });
  useEffect(() => {
    if (!file) return;
    const stop = new AbortController();
    const set = (patch: Partial<Preparing>) => { if (!stop.signal.aborted) setState({ file, hd, ready: null, progress: 0, error: null, ...patch }); };
    prepareMedia(file, { hd, signal: stop.signal, onProgress: (progress) => set({ progress }) }).then(
      (ready) => set({ ready, progress: 1 }),
      (error: unknown) => set({ error: error instanceof Error ? error.message : "This file could not be prepared." }),
    );
    return () => stop.abort();
  }, [file, hd]);
  return state.file === file && state.hd === hd ? state : { ready: null, progress: 0, error: null };
}
