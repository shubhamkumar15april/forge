import { importKey, sealPiece } from "./cipher";
import { prepareLesson } from "./prepare";
import { fromBase64, type Piece, type PieceLinks } from "./shared";

/** What the upload needs from the server. */
export interface UploadApi {
  start: (input: { hd: boolean; size: number }) => Promise<{ videoId: string; key: string }>;
  links: (videoId: string, from: number) => Promise<PieceLinks>;
  finish: (videoId: string, input: { mime: string; init: string; seconds: number; pieces: string }) => Promise<UploadedVideo>;
  drop: (videoId: string) => Promise<unknown>;
}
export interface UploadedVideo { videoId: string; seconds: number; bytes: number }
export interface UploadState { done: number; sentBytes: number; waiting: boolean }

/** Pieces on their way at once. More would only fill the memory. */
const AT_ONCE = 3;
const RETRY_AFTER = [1_000, 3_000, 10_000, 30_000];

/**
 * Converts, encrypts and sends one lesson, piece by piece, so even a long video
 * never sits in memory or leaves this device readable.
 */
export async function uploadLesson(file: File, { hd, signal, onState, api }: { hd: boolean; signal: AbortSignal; onState: (state: UploadState) => void; api: UploadApi }): Promise<UploadedVideo> {
  // One failed piece stops everything else.
  const stop = new AbortController();
  const all = stop.signal;
  const cancel = () => stop.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  const state: UploadState = { done: 0, sentBytes: 0, waiting: false };
  const show = (patch: Partial<UploadState>) => { Object.assign(state, patch); if (!all.aborted) onState({ ...state }); };
  let video: { id: string; key: CryptoKey } | null = null;
  const pieces: Piece[] = [];
  const sending = new Set<Promise<void>>();
  let failure: unknown = null;

  const urls = new Map<number, string>();
  let asking: Promise<void> | null = null;
  const linkFor = async (index: number): Promise<string> => {
    while (!urls.has(index)) {
      asking ??= api.links(video!.id, index).then((batch) => batch.urls.forEach((url, i) => urls.set(batch.from + i, url))).finally(() => { asking = null; });
      await asking;
    }
    return urls.get(index)!;
  };
  const send = async (index: number, sealed: ArrayBuffer) => {
    for (let attempt = 0; ; attempt++) {
      all.throwIfAborted();
      const status = await linkFor(index).then((url) => fetch(url, { method: "PUT", body: sealed, signal: all })).then((r) => r.status, () => 0);
      all.throwIfAborted();
      if (status >= 200 && status < 300) break;
      const wait = RETRY_AFTER[attempt];
      if (wait === undefined) {
        throw new Error(status ? `The storage refused the upload (${status}). Check the R2 settings in docs/STUDENT_APP.md.` : "The connection was lost. Try the upload again when it is back.");
      }
      // A link lasts a few hours; a slow upload may need new ones.
      if (status === 403) urls.clear();
      show({ waiting: true });
      await pause(wait, all);
    }
    show({ waiting: false, sentBytes: state.sentBytes + sealed.byteLength });
  };

  try {
    const { mime, init, seconds } = await prepareLesson(file, {
      hd, signal: all,
      onProgress: (done) => show({ done }),
      begin: async (size) => {
        const { videoId, key } = await api.start({ hd, size });
        video = { id: videoId, key: await importKey(fromBase64(key), "encrypt") };
      },
      onPiece: async (startMs, data) => {
        const index = pieces.length;
        const sealed = await sealPiece(video!.key, video!.id, index, data);
        pieces.push([startMs, sealed.byteLength]);
        const job = send(index, sealed).catch((error: unknown) => { failure ??= error; stop.abort(); }).finally(() => sending.delete(job));
        sending.add(job);
        if (sending.size >= AT_ONCE) await Promise.race(sending);
      },
    });
    await Promise.all(sending);
    if (failure) throw failure;
    signal.throwIfAborted();
    return await api.finish(video!.id, { mime, init, seconds, pieces: JSON.stringify(pieces) });
  } catch (error) {
    stop.abort();
    // The files of a stopped upload would only take up room.
    if (video) void api.drop((video as { id: string }).id).catch(() => undefined);
    signal.throwIfAborted();
    throw failure ?? error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(done, ms);
  function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done);
});
