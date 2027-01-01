import type { Codec, Kind } from "./types";
import { tuneParts, type Sound } from "./quality";

/**
 * A connection straight to the other person, for when two people are alone in a class. It uses
 * none of Cloudflare's free data, unless their networks only allow it through the TURN relay.
 *
 * The first person offers one line for each kind up front, so cameras and microphones start and
 * stop without agreeing on anything again. The room passes on the descriptions (`signal`).
 */
export type Signal = { offer: string } | { answer: string } | { ice: RTCIceCandidateInit } | { renew: true } | { need: Need };
interface Need { cam: boolean; screen: boolean }
const KINDS: Kind[] = ["mic", "cam", "screen", "sound"];
const OPEN_MS = 15_000;
const LOST_MS = 5_000;

export interface DirectOptions {
  id: string;
  other: string;
  /** This side makes the offers. */
  first: boolean;
  ice: RTCIceServer[];
  send: (data: Signal) => void;
  codec: (kind: Kind) => Codec;
  sound: (kind: Kind) => Sound;
  order: (codec: Codec) => RTCRtpCodec[];
  encodings: (kind: Kind, track: MediaStreamTrack, codec: Codec) => RTCRtpEncodingParameters[] | null;
  limit: (sender: RTCRtpSender, layers: RTCRtpEncodingParameters[]) => Promise<void>;
  onUp: () => void;
  onDown: () => void;
  onMedia: () => void;
}

export function createDirectCall(options: DirectOptions) {
  const { id, other, first, send } = options;
  const pc = new RTCPeerConnection({ iceServers: options.ice, bundlePolicy: "max-bundle" });
  let lines: RTCRtpTransceiver[] = [];
  let want = new Map<Kind, MediaStreamTrack>();
  const sending = new Map<Kind, MediaStreamTrack>();
  let theirNeed: Need = { cam: true, screen: true };
  let ourNeed = "";
  /** The settings that were agreed last. */
  let agreed = "";
  let up = false;
  let closed = false;
  const early: RTCIceCandidateInit[] = [];
  let work = Promise.resolve();
  const line = (kind: Kind) => lines[KINDS.indexOf(kind)];

  const fail = () => { if (!closed) options.onDown(); };
  /** One step at a time; a step that fails ends the call, and Cloudflare carries on. */
  const next = (step: () => Promise<void>) => { work = work.then(() => (closed ? undefined : step())).catch((error: unknown) => { if (!closed) { console.warn("Direct call ended", { message: error instanceof Error ? error.message : "unknown" }); fail(); } }); };
  let timer = setTimeout(fail, OPEN_MS);
  pc.onconnectionstatechange = () => {
    if (closed) return;
    if (pc.connectionState === "connected") {
      clearTimeout(timer);
      if (!up) { up = true; options.onUp(); }
    } else if (pc.connectionState === "failed") fail();
    else if (pc.connectionState === "disconnected") { clearTimeout(timer); timer = setTimeout(fail, LOST_MS); }
  };
  pc.onicecandidate = ({ candidate }) => { if (candidate && !closed) send({ ice: candidate.toJSON() }); };

  const settings = () => JSON.stringify([options.sound("mic"), options.sound("sound"), options.codec("cam"), options.codec("screen")]);
  /** Each side says how it wants to send; both descriptions carry it. */
  const theirs = (sdp: string) => tuneParts(sdp, (part) => options.sound(KINDS[part]!));
  const ours = (sdp: string) => tuneParts(sdp, () => ({ music: true, dtx: true }));
  function prefer() {
    for (const kind of ["cam", "screen"] as const) line(kind)!.setCodecPreferences?.(options.order(options.codec(kind)));
  }
  async function offer() {
    if (!lines.length) lines = KINDS.map((kind) => pc.addTransceiver(kind === "mic" || kind === "sound" ? "audio" : "video", { direction: "sendrecv" }));
    prefer();
    await put();
    agreed = settings();
    const made = await pc.createOffer();
    await pc.setLocalDescription({ type: "offer", sdp: ours(made.sdp ?? "") });
    send({ offer: pc.localDescription!.sdp });
  }
  async function flush() {
    for (const candidate of early.splice(0)) await pc.addIceCandidate(candidate).catch(() => undefined);
  }
  async function hear(data: Signal) {
    if ("ice" in data) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.ice).catch(() => undefined);
      else early.push(data.ice);
    } else if ("offer" in data) {
      await pc.setRemoteDescription({ type: "offer", sdp: theirs(data.offer) });
      lines = pc.getTransceivers();
      for (const transceiver of lines) transceiver.direction = "sendrecv";
      prefer();
      await put();
      agreed = settings();
      const made = await pc.createAnswer();
      await pc.setLocalDescription({ type: "answer", sdp: ours(made.sdp ?? "") });
      send({ answer: pc.localDescription!.sdp });
      await flush();
    } else if ("answer" in data) {
      if (pc.signalingState !== "have-local-offer") return;
      await pc.setRemoteDescription({ type: "answer", sdp: theirs(data.answer) });
      await flush();
      await put();
    } else if ("renew" in data) await offer();
    else { theirNeed = data.need; await put(); }
    options.onMedia();
  }

  /** Puts the tracks on their lines, or takes them off. */
  async function put() {
    for (const kind of KINDS) {
      const sender = line(kind)?.sender;
      if (!sender) continue;
      const track = want.get(kind) ?? null;
      // Pausing costs the other person nothing: it is what they asked for.
      const shown = track && (kind === "cam" || kind === "screen") && !theirNeed[kind] ? null : track;
      if (sender.track !== shown) await sender.replaceTrack(shown);
      if (track) sending.set(kind, track); else sending.delete(kind);
      const layers = track ? options.encodings(kind, track, options.codec(kind)) : null;
      if (layers) await options.limit(sender, layers);
    }
  }

  if (first) next(offer);
  return {
    id, other,
    get up() { return up; },
    receive(call: string, data: Signal) { if (call === id) next(() => hear(data)); },
    /** What this person wants to send now. */
    fill(tracks: Map<Kind, MediaStreamTrack>) {
      want = tracks;
      for (const kind of KINDS) if (want.has(kind)) sending.set(kind, want.get(kind)!); else sending.delete(kind);
      if (!lines.length) return;
      next(async () => {
        await put();
        if (pc.signalingState === "stable" && settings() !== agreed) {
          if (first) await offer();
          else { agreed = settings(); send({ renew: true }); }
        }
      });
    },
    /** Asks the other side to pause what is not on screen. */
    need(now: Need) {
      const text = JSON.stringify(now);
      if (text === ourNeed || !up) return;
      ourNeed = text;
      send({ need: now });
    },
    sends: (kind: Kind) => sending.has(kind),
    kinds: () => KINDS.filter((kind) => sending.has(kind)),
    track: (kind: Kind) => (up ? line(kind)?.receiver.track ?? null : null),
    receiver: (kind: Kind) => line(kind)?.receiver ?? null,
    sender: (kind: Kind) => line(kind)?.sender ?? null,
    async relayed() { return (await relay()).relayed; },
    /** What Cloudflare's relay sent to this device. Only that is counted. */
    async relayedBytes() {
      const now = await relay();
      return now.relayed ? now.bytes : 0;
    },
    close() {
      closed = true;
      clearTimeout(timer);
      pc.onconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.close();
    },
  };

  async function relay(): Promise<{ relayed: boolean; bytes: number }> {
    if (closed) return { relayed: false, bytes: 0 };
    const report = await pc.getStats().catch(() => null);
    interface Stat { type: string; selectedCandidatePairId?: string; nominated?: boolean; state?: string; localCandidateId?: string; bytesReceived?: number }
    let pair = undefined as Stat | undefined;
    report?.forEach((s: Stat) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pair = report.get(s.selectedCandidatePairId) as Stat | undefined;
      else if (!pair && s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s;
    });
    const local = pair?.localCandidateId ? report?.get(pair.localCandidateId) as { candidateType?: string } | undefined : undefined;
    return { relayed: local?.candidateType === "relay", bytes: pair?.bytesReceived ?? 0 };
  }
}
export type DirectCall = ReturnType<typeof createDirectCall>;
