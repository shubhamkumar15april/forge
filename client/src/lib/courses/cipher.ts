/**
 * AES-256-GCM for course videos. Every video has its own key. The piece's number
 * is its nonce and the video's id is bound in, so a piece opens only in its own
 * place in its own video. A key must never encrypt two different videos: an upload
 * that starts again gets a new video and a new key.
 */
const nonce = (index: number) => {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setUint32(8, index);
  return bytes;
};
const settings = (videoId: string, index: number) => ({ name: "AES-GCM", iv: nonce(index), additionalData: new TextEncoder().encode(videoId) });

/** The key can be used by this app but not read back out of the browser. */
export const importKey = (raw: Uint8Array<ArrayBuffer>, use: "encrypt" | "decrypt") => crypto.subtle.importKey("raw", raw, "AES-GCM", false, [use]);

export const sealPiece = (key: CryptoKey, videoId: string, index: number, data: BufferSource): Promise<ArrayBuffer> =>
  crypto.subtle.encrypt(settings(videoId, index), key, data);

export async function openPiece(key: CryptoKey, videoId: string, index: number, data: BufferSource): Promise<ArrayBuffer> {
  try {
    return await crypto.subtle.decrypt(settings(videoId, index), key, data);
  } catch {
    throw new Error("This part of the video is damaged. Remove the lesson from this phone and save it again.");
  }
}
