import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input, Mp4OutputFormat, Output, StreamTarget, type InputVideoTrack } from "mediabunny";
import { alreadySmall, fileSize, planVideo } from "../media/plan";
import { convert, describe, keepAwake } from "../media/video";
import { MAX_LESSON_BYTES, MAX_PIECE_BYTES, MAX_PIECES, PIECE_SECONDS, toBase64 } from "./shared";

/** A copied video needs a place to cut at least this often, or skipping ahead would be slow. */
const MAX_KEY_GAP = 12;

export interface LessonSource {
  hd: boolean;
  signal: AbortSignal;
  /** 0 to 1. */
  onProgress: (done: number) => void;
  /** Called once, before the work starts, with the size to expect. */
  begin: (bytes: number) => Promise<void>;
  /** One piece in playing order. The conversion waits while this promise is open. */
  onPiece: (startMs: number, data: Uint8Array<ArrayBuffer>) => Promise<void>;
}

/** Turns any video this device can open into short MP4 pieces, one after the other, without holding the whole film in memory. */
export async function prepareLesson(file: File, { hd, signal, onProgress, begin, onPiece }: LessonSource): Promise<{ mime: string; init: string; seconds: number }> {
  const awake = await keepAwake();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (!track) throw new Error("This file could not be read as a video.");
    const source = await describe(input, track, file.size);
    const plan = planVideo(source, hd ? "hd" : "small");
    const copy = alreadySmall(source, plan) && await canCopy(track);
    const expected = copy ? file.size : plan.estimatedBytes;
    if (expected > MAX_LESSON_BYTES || source.durationSeconds / PIECE_SECONDS > MAX_PIECES) {
      throw new Error(`This lesson would be about ${fileSize(expected)}. The most is ${fileSize(MAX_LESSON_BYTES)}. Split it into two lessons${hd ? ", or turn HD off" : ""}.`);
    }
    await begin(Math.max(1, expected));

    const header: Uint8Array[] = [];
    let moof: { data: Uint8Array; start: number } | null = null;
    let ready: { data: Uint8Array<ArrayBuffer>; start: number }[] = [];
    const hand = async () => {
      const pieces = ready;
      ready = [];
      for (const piece of pieces) await onPiece(piece.start, piece.data);
    };
    const output = new Output({
      format: new Mp4OutputFormat({
        fastStart: "fragmented", minimumFragmentDuration: PIECE_SECONDS,
        onFtyp: (data) => { header.push(data.slice()); },
        onMoov: (data) => { header.push(data.slice()); },
        onMoof: (data, _, timestamp) => { moof = { data: data.slice(), start: Math.max(0, Math.round(timestamp * 1000)) }; },
        onMdat: (data) => {
          if (!moof) return;
          if (data.byteLength > MAX_PIECE_BYTES / 2) throw new Error("This video cannot be cut into pieces. Export it again as MP4 and retry.");
          ready.push({ data: join([moof.data, data]), start: moof.start });
          moof = null;
        },
      }),
      // What is written matters only for its pace: the encoder waits until the pieces so far are on their way.
      target: new StreamTarget(new WritableStream({ write: hand })),
    });
    await convert({ input, track, plan: copy ? null : plan, output, signal, onProgress, otherwise: "" });
    await hand();
    return { mime: await output.getMimeType(), init: toBase64(join(header)), seconds: Math.max(1, Math.round(source.durationSeconds)) };
  } finally {
    input.dispose();
    awake();
  }
}

/** H.264 that is upright and has full pictures often enough can stay as it is. */
async function canCopy(track: InputVideoTrack): Promise<boolean> {
  if (await track.getCodec() !== "avc" || await track.getRotation() !== 0) return false;
  const sink = new EncodedPacketSink(track);
  let last: number | null = null;
  for (let packet = await sink.getFirstKeyPacket({ metadataOnly: true }); packet; packet = await sink.getNextKeyPacket(packet, { metadataOnly: true })) {
    if (last !== null && packet.timestamp - last > MAX_KEY_GAP) return false;
    last = packet.timestamp;
  }
  return last !== null && await track.computeDuration() - last <= MAX_KEY_GAP;
}

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.byteLength; }
  return all;
}
