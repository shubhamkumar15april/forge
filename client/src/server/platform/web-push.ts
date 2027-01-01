import "server-only";
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

/**
 * Web Push: alerts that reach a phone or computer while the app is closed.
 * Free, with no account to open. The message is encrypted for the one device (RFC 8291) and
 * signed with the server's own key (VAPID, RFC 8292), so the push services cannot read it.
 */
export interface PushKeys { publicKey: string; privateKey: string }
export interface PushTarget { endpoint: string; p256dh: string; auth: string }

/** The browsers' push services. A subscription address comes from the browser, so nothing else is ever called. */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password
      && (PUSH_HOSTS.includes(url.hostname) || url.hostname.endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}

const bytes = (value: string) => Buffer.from(value, "base64url");
const isPoint = (value: Buffer) => value.length === 65 && value[0] === 4;

/** The two keys a browser hands over must have the right shape before they are stored. */
export function isPushTarget({ endpoint, p256dh, auth }: PushTarget): boolean {
  return isPushEndpoint(endpoint) && isPoint(bytes(p256dh)) && bytes(auth).length === 16;
}

export function createPushKeys(): PushKeys {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  // A private key is 32 bytes; short ones lose their leading zeros.
  const privateKey = Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32);
  return { publicKey: pair.getPublicKey().toString("base64url"), privateKey: privateKey.toString("base64url") };
}

/** Encrypts one message for one device ("aes128gcm" content coding, a single record). */
export function encryptPush(target: PushTarget, message: string, salt = randomBytes(16), sender = createPushKeys()): Buffer {
  const device = bytes(target.p256dh);
  const own = createECDH("prime256v1");
  own.setPrivateKey(bytes(sender.privateKey));
  const ownPublic = own.getPublicKey();
  const shared = own.computeSecret(device);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), device, ownPublic]);
  const secret = Buffer.from(hkdfSync("sha256", shared, bytes(target.auth), info, 32));
  const key = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: nonce\0", 12));
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // 0x02 marks the last (and only) record.
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(message, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = ownPublic.length;
  return Buffer.concat([header, ownPublic, body]);
}

/** Proves to the push service which server is calling. */
export function pushAuthorization(keys: PushKeys, endpoint: string, contact: string, now = Date.now()): string {
  const point = bytes(keys.publicKey);
  const key = createPrivateKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256", d: keys.privateKey, x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url"),
  } });
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  // As PEM text: Workers do not accept the key object next to `dsaEncoding`.
  const pem = key.export({ type: "pkcs8", format: "pem" });
  const signature = sign("sha256", Buffer.from(unsigned), { key: pem, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}

/** "gone" means the device unsubscribed or was reset, so its address can be forgotten. */
export async function sendPush(target: PushTarget, message: object, authorization: string): Promise<"sent" | "gone" | "failed"> {
  if (!isPushEndpoint(target.endpoint)) return "gone";
  try {
    const response = await fetch(target.endpoint, {
      method: "POST",
      headers: { Authorization: authorization, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "normal" },
      body: new Uint8Array(encryptPush(target, JSON.stringify(message))),
      redirect: "manual", // Workers refuse "error"; a redirect is not "ok", so it still fails.
      signal: AbortSignal.timeout(8000),
    });
    await response.body?.cancel();
    if (response.ok) return "sent";
    return response.status === 404 || response.status === 410 ? "gone" : "failed";
  } catch {
    return "failed";
  }
}
