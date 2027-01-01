/**
 * Plays an encrypted lesson in a <video>. Pieces are fetched (from the internet or
 * from the phone), opened in memory and handed to the browser a little ahead of
 * the picture, so there is never a playable file or link to copy.
 *
 * Used by the student app and by the admin's preview. iPhones need iOS 17.1.
 */
import { importKey, openPiece } from "./cipher";
import { fromBase64, type PieceLinks, type VideoInfo, type VideoTicket } from "./shared";

/** Gets one piece, still encrypted. */
export type ReadPiece = (index: number, signal: AbortSignal) => Promise<ArrayBuffer>;
export interface Film { info: VideoInfo; key: CryptoKey; read: ReadPiece }

const AHEAD_SECONDS = 40;
const BEHIND_SECONDS = 20;
const TRIES = 3;

type SourceClass = typeof MediaSource;
const sourceClass = (): SourceClass | undefined => {
  const all = globalThis as unknown as { MediaSource?: SourceClass; ManagedMediaSource?: SourceClass };
  return all.MediaSource ?? all.ManagedMediaSource;
};
export const canPlayLessons = () => Boolean(sourceClass()) && Boolean(globalThis.crypto?.subtle);

export class LinkExpired extends Error {}

/** A lesson over the internet. `more` gets links for later pieces, and new ones when the old have expired. */
export async function onlineFilm(ticket: VideoTicket, more: (from: number) => Promise<PieceLinks>, get: (url: string, signal: AbortSignal) => Promise<ArrayBuffer> = download): Promise<Film> {
  return { info: ticket, key: await importKey(fromBase64(ticket.key), "decrypt"), read: linkReader(ticket, more, get) };
}

export function linkReader(first: PieceLinks, more: (from: number) => Promise<PieceLinks>, get: (url: string, signal: AbortSignal) => Promise<ArrayBuffer> = download): ReadPiece {
  const urls = new Map(first.urls.map((url, i) => [first.from + i, url]));
  const renew = async (index: number) => { for (const [i, url] of (await more(index)).urls.entries()) urls.set(index + i, url); };
  return async (index, signal) => {
    if (!urls.has(index)) await renew(index);
    try {
      return await get(urls.get(index)!, signal);
    } catch (error) {
      if (!(error instanceof LinkExpired)) throw error;
      await renew(index);
      return get(urls.get(index)!, signal);
    }
  };
}

export async function download(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  if (response.status === 403) throw new LinkExpired("The link has expired.");
  if (!response.ok) throw new Error("The video could not be loaded.");
  return response.arrayBuffer();
}

/** Starts feeding `video`. Returns the function that stops it. */
export function play(video: HTMLVideoElement, film: Film, onError: (message: string) => void): () => void {
  const { info, key, read } = film;
  const Source = sourceClass();
  if (!Source) {
    onError("This device can't play lessons. Update it: an iPhone needs iOS 17.1 or newer.");
    return () => undefined;
  }
  if (!Source.isTypeSupported(info.mime)) {
    onError("This device can't play this lesson. Update the app or the browser and try again.");
    return () => undefined;
  }
  const source = new Source();
  const address = URL.createObjectURL(source);
  const ended = new AbortController();
  const starts = info.pieces.map(([ms]) => ms / 1000);
  const tries = new Map<number, number>();
  let buffer: SourceBuffer | null = null;
  let busy = false;
  let loading: { index: number; stop: AbortController } | null = null;
  let ahead = AHEAD_SECONDS;

  const fail = (message: string) => {
    if (ended.signal.aborted) return;
    stop();
    onError(message);
  };
  const settled = (change: () => void) => new Promise<void>((resolve, reject) => {
    const target = buffer!;
    const done = () => { target.removeEventListener("updateend", done); resolve(); };
    target.addEventListener("updateend", done);
    try { change(); } catch (error) { target.removeEventListener("updateend", done); reject(error as Error); }
  });
  const covered = (time: number) => {
    const ranges = buffer!.buffered;
    for (let i = 0; i < ranges.length; i++) if (time >= ranges.start(i) - 0.3 && time <= ranges.end(i)) return true;
    return false;
  };
  const loaded = (i: number) => covered(starts[i]! + 0.05) && (i === starts.length - 1 || covered(starts[i + 1]! - 0.3));
  /** The first piece that is missing between the picture now and a little ahead. */
  const wanted = (): number | null => {
    const now = video.currentTime;
    let i = Math.max(0, starts.findLastIndex((start) => start <= now));
    for (; i < starts.length && (starts[i]! < now + ahead || starts[i]! <= now); i++) if (!loaded(i)) return i;
    return null;
  };
  /** Steps over a tiny gap, such as sound that starts a moment before the picture. */
  const stepOver = () => {
    if (!buffer || video.seeking) return;
    const now = video.currentTime;
    const ranges = buffer.buffered;
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i);
      if (now < start && start - now < 0.6) { video.currentTime = start + 0.01; return; }
      if (now <= ranges.end(i)) return;
    }
  };

  async function pump() {
    if (busy || !buffer || ended.signal.aborted) return;
    busy = true;
    try {
      for (let index = wanted(); index !== null; index = wanted()) {
        const count = (tries.get(index) ?? 0) + 1;
        tries.set(index, count);
        if (count > TRIES) return fail("This lesson could not be loaded. Check the connection and open it again.");
        loading = { index, stop: new AbortController() };
        let data: ArrayBuffer;
        try {
          data = await read(index, loading.stop.signal);
        } catch (error) {
          if (ended.signal.aborted) return;
          if (loading.stop.signal.aborted) { tries.set(index, count - 1); continue; }
          if (count >= TRIES) return fail(error instanceof Error && error.message !== "Failed to fetch" ? error.message : "No connection. Save the lesson on this phone to watch it offline.");
          await new Promise((resolve) => setTimeout(resolve, count * 1000));
          continue;
        } finally {
          loading = null;
        }
        const clear = await openPiece(key, info.videoId, index, data);
        if (ended.signal.aborted) return;
        try {
          await settled(() => buffer!.appendBuffer(clear));
          tries.set(index, loaded(index) ? 0 : count);
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") throw error;
          // The device keeps less in memory than hoped: stay closer to the picture.
          tries.set(index, count - 1);
          ahead = Math.max(10, ahead / 2);
          await dropBehind(2);
          return;
        }
        await dropBehind(BEHIND_SECONDS);
        stepOver();
      }
      if (source.readyState === "open" && loaded(starts.length - 1)) source.endOfStream();
    } catch (error) {
      fail(error instanceof Error ? error.message : "This lesson could not be played.");
    } finally {
      busy = false;
    }
  }
  async function dropBehind(seconds: number) {
    const until = video.currentTime - seconds;
    const ranges = buffer!.buffered;
    if (until > 10 && ranges.length && ranges.start(0) < until - 10) await settled(() => buffer!.remove(0, until));
  }

  const onSeek = () => {
    // Skipping ahead must not wait for a piece nobody needs any more.
    if (loading && buffer && wanted() !== loading.index) loading.stop.abort();
    void pump();
  };
  const onWait = () => { stepOver(); void pump(); };
  const onFault = () => fail("This lesson could not be played on this device.");
  video.addEventListener("timeupdate", pump);
  video.addEventListener("seeking", onSeek);
  video.addEventListener("waiting", onWait);
  video.addEventListener("error", onFault);
  source.addEventListener("sourceopen", () => {
    void (async () => {
      if (ended.signal.aborted) return;
      buffer = source.addSourceBuffer(info.mime);
      source.duration = info.seconds;
      await settled(() => buffer!.appendBuffer(fromBase64(info.init)));
      await pump();
    })().catch(onFault);
  }, { once: true });
  // Without this an iPhone refuses to play from memory. It also keeps the film off other screens.
  video.disableRemotePlayback = true;
  video.src = address;

  function stop() {
    if (ended.signal.aborted) return;
    ended.abort();
    loading?.stop.abort();
    video.removeEventListener("timeupdate", pump);
    video.removeEventListener("seeking", onSeek);
    video.removeEventListener("waiting", onWait);
    video.removeEventListener("error", onFault);
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(address);
  }
  return stop;
}
