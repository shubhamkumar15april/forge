import { BufferTarget, CanvasSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, MediaStreamAudioTrackSource, Mp4OutputFormat, Output, Quality, StreamTarget, type StreamTargetChunk } from "mediabunny";
import { fitGrid, initials, type Scene, type Tile } from "./layout";

/**
 * Records a live class on this computer. It draws the pictures and mixes the sound here and
 * writes an MP4 straight into the chosen folder, so nothing is uploaded and a long class
 * does not fill the memory. The MP4 is written in fragments: if the computer switches off,
 * everything up to the last safety save can still be played.
 */
export interface RecorderSources {
  scene: () => Scene;
  picture: (tile: Tile) => MediaStreamTrack | null;
  sounds: () => MediaStreamTrack[];
}
export interface RecorderOptions {
  sources: RecorderSources;
  /** Where to write; null keeps it in memory and returns it at the end. */
  file: FileSystemFileHandle | null;
  height: 720 | 1080;
  onFailure: (message: string) => void;
}
export const RECORDING = {
  720: { width: 1280, video: 2_500_000, gbPerHour: 1.2 },
  1080: { width: 1920, video: 4_500_000, gbPerHour: 2.1 },
} as const;
const FPS = 30;
const AUDIO = 160_000;
/** The first safety save comes early, then every ten minutes. */
const FIRST_SAVE_MS = 30_000;
const SAVE_MS = 10 * 60_000;

/** The newest picture of one track. Unlike a video element it also runs while the tab is in the background. */
interface Tap { track: MediaStreamTrack; image: () => { source: CanvasImageSource; width: number; height: number } | null; stop: () => void }
type FrameReader = { readable: ReadableStream<VideoFrame> };
function tap(track: MediaStreamTrack): Tap {
  const Processor = (globalThis as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => FrameReader }).MediaStreamTrackProcessor;
  if (Processor) {
    // A copy, because reading a track to its end also ends it.
    const copy = track.clone();
    const reader = new Processor({ track: copy, maxBufferSize: 1 }).readable.getReader();
    let frame: VideoFrame | null = null;
    let stopped = false;
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (stopped || done || !value) { value?.close(); return; }
        frame?.close();
        frame = value;
      }
    })();
    return {
      track, image: () => (frame ? { source: frame, width: frame.displayWidth, height: frame.displayHeight } : null),
      stop() { stopped = true; frame?.close(); frame = null; void reader.cancel().catch(() => undefined); copy.stop(); },
    };
  }
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  void video.play().catch(() => undefined);
  return { track, image: () => (video.videoWidth ? { source: video, width: video.videoWidth, height: video.videoHeight } : null), stop() { video.srcObject = null; } };
}

/** A fragmented file starts out saying it is 0 seconds long. This writes the real length, so players can jump. */
export function withLength(moov: Uint8Array, seconds: number): { offset: number; bytes: Uint8Array<ArrayBuffer> }[] {
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const edits: { offset: number; bytes: Uint8Array<ArrayBuffer> }[] = [];
  let scale = 1000;
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to;) {
      const size = view.getUint32(at);
      const type = String.fromCharCode(...moov.subarray(at + 4, at + 8));
      if (size < 8 || at + size > to) return;
      const wide = moov[at + 8] === 1;
      const field = type === "mvhd" ? { at: at + (wide ? 32 : 24), scale: scale = view.getUint32(at + (wide ? 28 : 20)) }
        : type === "tkhd" ? { at: at + (wide ? 36 : 28), scale } : type === "mdhd" ? { at: at + (wide ? 32 : 24), scale: view.getUint32(at + (wide ? 28 : 20)) } : null;
      if (field) {
        const bytes = new Uint8Array(wide ? 8 : 4);
        const units = Math.round(seconds * field.scale);
        if (wide) new DataView(bytes.buffer).setBigUint64(0, BigInt(units));
        else new DataView(bytes.buffer).setUint32(0, Math.min(units, 0xfffffffe));
        edits.push({ offset: field.at, bytes });
      }
      if (type === "moov" || type === "trak" || type === "mdia") walk(at + 8, at + size);
      at += size;
    }
  };
  walk(0, moov.byteLength);
  return edits;
}

export async function startRecording({ sources, file, height, onFailure }: RecorderOptions) {
  const { width, video: bitrate } = RECORDING[height];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
  const videoQuality = new Quality({ bitrate });
  const audioQuality = new Quality({ bitrate: AUDIO });
  const [videoCodec, audioCodec] = await Promise.all([
    getFirstEncodableVideoCodec(["avc", "vp9", "av1", "vp8"], { width, height, quality: videoQuality }),
    getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 2, sampleRate: 48_000, quality: audioQuality }),
  ]);
  if (!videoCodec) throw new Error("This browser can't record video. Use the newest Chrome or Edge on a computer.");

  // ---------- The file ----------
  let writer = file ? await file.createWritable() : null;
  let bytes = 0;
  let moov: { data: Uint8Array; position: number } | null = null;
  let seconds = 0;
  let nextSave = Date.now() + FIRST_SAVE_MS;
  const stream = new WritableStream<StreamTargetChunk>({
    async write({ data, position }) {
      await writer!.write({ type: "write", data, position });
      bytes = Math.max(bytes, position + data.byteLength);
      if (Date.now() < nextSave) return;
      // The browser shows a file in the folder only once it is closed, so close it and go on.
      const from = Date.now();
      await writer!.close();
      writer = await file!.createWritable({ keepExistingData: true });
      nextSave = Date.now() + Math.max(SAVE_MS, (Date.now() - from) * 30);
    },
    async close() {
      if (moov) for (const edit of withLength(moov.data, seconds)) await writer!.write({ type: "write", data: edit.bytes, position: moov.position + edit.offset });
      await writer!.close();
    },
    async abort() { await writer?.close().catch(() => undefined); },
    // Room for more than a minute, so a safety save does not stop the picture.
  }, new CountQueuingStrategy({ highWaterMark: 80 }));
  const memory = file ? null : new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat(file ? { fastStart: "fragmented", minimumFragmentDuration: 2, onMoov: (data, position) => { moov = { data: data.slice(), position }; } } : { fastStart: "in-memory" }),
    target: memory ?? new StreamTarget(stream, { chunked: true, chunkSize: 1 << 20 }),
  });

  // ---------- The sound ----------
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: "playback" });
  const mixed = context.createMediaStreamDestination();
  mixed.channelCount = 2;
  // Many people at once would distort.
  const limit = context.createDynamicsCompressor();
  limit.threshold.value = -4;
  limit.ratio.value = 12;
  limit.attack.value = 0.003;
  limit.connect(mixed);
  const playing = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
  function mix() {
    const wanted = new Set(sources.sounds().filter((t) => t.readyState === "live"));
    for (const [track, node] of playing) if (!wanted.has(track)) { node.disconnect(); playing.delete(track); }
    for (const track of wanted) {
      if (playing.has(track)) continue;
      const node = context.createMediaStreamSource(new MediaStream([track]));
      node.connect(limit);
      playing.set(track, node);
    }
  }
  await context.resume();
  mix();

  const picture = new CanvasSource(canvas, { codec: videoCodec, quality: videoQuality, keyFrameInterval: 4 });
  output.addVideoTrack(picture, { frameRate: FPS });
  const sound = audioCodec ? new MediaStreamAudioTrackSource(mixed.stream.getAudioTracks()[0] as MediaStreamAudioTrack, { codec: audioCodec, quality: audioQuality }, { timestampBase: "zero" }) : null;
  if (sound) output.addAudioTrack(sound);

  // ---------- The picture ----------
  const taps = new Map<string, Tap>();
  function drawTile(tile: Tile, x: number, y: number, w: number, h: number, small: boolean) {
    const track = sources.picture(tile);
    let held = taps.get(tile.key);
    if (held && held.track !== track) { held.stop(); taps.delete(tile.key); held = undefined; }
    if (!held && track) { held = tap(track); taps.set(tile.key, held); }
    const image = held?.image();
    paint.save();
    paint.beginPath();
    paint.roundRect(x, y, w, h, small ? 10 : 0);
    paint.clip();
    paint.fillStyle = small ? "#23202b" : "#121016";
    paint.fillRect(x, y, w, h);
    if (image) {
      // The whole picture, never cropped: feet matter in a dance class.
      const scale = Math.min(w / image.width, h / image.height);
      paint.drawImage(image.source, x + (w - image.width * scale) / 2, y + (h - image.height * scale) / 2, image.width * scale, image.height * scale);
    } else {
      const r = Math.min(w, h) * 0.18;
      paint.fillStyle = "#4b4458";
      paint.beginPath();
      paint.arc(x + w / 2, y + h / 2, r, 0, Math.PI * 2);
      paint.fill();
      paint.fillStyle = "#fff";
      paint.font = `600 ${r * 0.8}px system-ui, sans-serif`;
      paint.textAlign = "center";
      paint.textBaseline = "middle";
      paint.fillText(initials(tile.person.name), x + w / 2, y + h / 2);
    }
    const size = Math.round(height / (small ? 48 : 40));
    paint.font = `500 ${size}px system-ui, sans-serif`;
    paint.textAlign = "left";
    paint.textBaseline = "middle";
    const label = tile.kind === "screen" ? `${tile.person.name}'s screen` : tile.person.name;
    const wide = Math.min(w - 16, paint.measureText(label).width + size * 1.2);
    paint.fillStyle = "rgb(0 0 0 / 55%)";
    paint.beginPath();
    paint.roundRect(x + 8, y + h - size * 1.9 - 8, wide, size * 1.9, 6);
    paint.fill();
    paint.fillStyle = "#fff";
    paint.fillText(label, x + 8 + size * 0.6, y + h - size * 0.95 - 8, wide - size);
    paint.restore();
  }
  function draw() {
    const { main, side } = sources.scene();
    paint.fillStyle = "#121016";
    paint.fillRect(0, 0, width, height);
    if (main.length > 1) {
      const gap = 8;
      const grid = fitGrid(main.length, width - gap * 2, height - gap * 2, 16 / 9, gap);
      const rows = Math.ceil(main.length / grid.columns);
      const top = (height - rows * grid.height - (rows - 1) * gap) / 2;
      main.forEach((tile, i) => {
        const row = Math.floor(i / grid.columns);
        const here = Math.min(grid.columns, main.length - row * grid.columns);
        const left = (width - here * grid.width - (here - 1) * gap) / 2;
        drawTile(tile, left + (i % grid.columns) * (grid.width + gap), top + row * (grid.height + gap), grid.width, grid.height, true);
      });
    } else if (main[0]) {
      const strip = side.length ? Math.round(width * 0.19) : 0;
      drawTile(main[0], 0, 0, width - strip, height, false);
      const h = Math.round((strip - 12) * 9 / 16);
      side.forEach((tile, i) => drawTile(tile, width - strip + 6, 6 + i * (h + 8), strip - 12, h, true));
    }
    const shown = new Set([...main, ...side].map((t) => t.key));
    for (const [key, held] of taps) if (!shown.has(key)) { held.stop(); taps.delete(key); }
  }

  // ---------- Running ----------
  let ended = false;
  function fail(error: unknown) {
    if (ended) return;
    ended = true;
    console.error("Recording stopped", error);
    release();
    void output.cancel().catch(() => undefined);
    const name = (error as { name?: string } | null)?.name;
    onFailure(name === "QuotaExceededError" ? "The disk is full, so the recording stopped. What was saved until then is in the folder."
      : name === "NotFoundError" || name === "NotAllowedError" ? "The recording folder can't be reached any more, so the recording stopped."
        : "The recording stopped because of a problem on this computer.");
  }
  const clock = new Worker("/live-clock.js");
  function release() {
    clock.terminate();
    taps.forEach((t) => t.stop());
    taps.clear();
    void context.close().catch(() => undefined);
  }
  await output.start();
  const began = performance.now();
  void sound?.errorPromise.catch(fail);
  let busy = false;
  let ticks = 0;
  let last = -1;
  clock.onmessage = () => {
    if (ended) return;
    if (ticks++ % 15 === 0) mix();
    if (busy) return;
    const at = (performance.now() - began) / 1000;
    if (at - last < 0.6 / FPS) return;
    last = seconds = at;
    draw();
    busy = true;
    picture.add(at, 1 / FPS).then(() => { busy = false; }, fail);
  };
  clock.postMessage(1000 / FPS);

  return {
    get bytes() { return bytes; },
    /** Finishes the file. Returns it when there was no folder to write into. */
    async stop(): Promise<Blob | null> {
      if (ended) return null;
      ended = true;
      clock.postMessage(0);
      try {
        await output.finalize();
      } finally {
        release();
      }
      return memory?.buffer ? new Blob([memory.buffer], { type: "video/mp4" }) : null;
    },
  };
}
export type ActiveRecording = Awaited<ReturnType<typeof startRecording>>;
