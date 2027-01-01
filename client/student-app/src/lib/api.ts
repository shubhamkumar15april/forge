import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { download as fetchPiece, LinkExpired } from "@/lib/courses/player";
import { fromBase64 } from "@/lib/courses/shared";

/**
 * Calls the academy server.
 *
 * In a browser or iPhone home-screen app this is a normal same-site request. In
 * the Android app it goes through the phone's own network layer, which keeps the
 * sign-in cookies outside the page where scripts cannot read them.
 */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
/** Status 0: no connection, or the server could not be reached. */
export const isOffline = (error: unknown) => error instanceof ApiError && error.status === 0;

const native = Capacitor.isNativePlatform();
const TIMEOUT_MS = 20_000;
let csrfToken: string | null = null;
/** Counts sign-ins on this phone, to tell answers to an older sign-in from current ones. */
let signIns = 0;

/** The academy allows one device per student, and this one is no longer it. */
export const isElsewhere = (error: unknown) => error instanceof ApiError && error.code === "signed-in-elsewhere";
let whenElsewhere: (error: ApiError) => Promise<void> = async () => undefined;
/** What to do when any request finds that the student signed in on another device. */
export const onElsewhere = (handler: typeof whenElsewhere) => { whenElsewhere = handler; };

interface Raw { status: number; data: unknown }

async function send(method: string, path: string, body?: unknown): Promise<Raw> {
  const url = `${__API_ORIGIN__}/api/v1${path}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-TOKEN"] = csrfToken;
  try {
    if (native) {
      const response = await CapacitorHttp.request({
        method, url, headers, data: body, responseType: "json", connectTimeout: TIMEOUT_MS, readTimeout: TIMEOUT_MS,
      });
      return { status: response.status, data: typeof response.data === "string" ? parse(response.data) : response.data };
    }
    const response = await fetch(url, {
      method, headers, credentials: "same-origin", cache: "no-store",
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, data: parse(await response.text()) };
  } catch {
    throw new ApiError(0, "offline", "You're offline. Connect to the internet and try again.");
  }
}

function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function remember(data: unknown) {
  const token = (data as { csrfToken?: unknown } | null)?.csrfToken;
  if (typeof token === "string" && token) csrfToken = token;
}

export async function api<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, retried = false): Promise<T> {
  // The security token lasts as long as the app stays open, so writes fetch it when it is missing.
  if (method !== "GET" && !csrfToken) remember((await send("GET", "/session")).data);
  const asked = signIns;
  const { status, data } = await send(method, path, body);
  if (status >= 200 && status < 300) {
    remember(data);
    if (path === "/auth/login") signIns += 1;
    return data as T;
  }
  const problem = (data ?? {}) as { type?: string; detail?: string };
  const code = problem.type?.split("/").pop() ?? "error";
  if (code === "csrf-validation-failed" && !retried) {
    csrfToken = null;
    return api<T>(method, path, body, true);
  }
  const error = new ApiError(status, code, problem.detail ?? "The academy server had a problem. Try again in a minute.");
  if (isElsewhere(error)) {
    // Asked just before the student signed in here again, so this is about the old sign-in.
    if (asked !== signIns && !retried) return api<T>(method, path, body, true);
    await whenElsewhere(error);
  }
  throw error;
}

/** One encrypted piece of a lesson, straight from the file storage. */
export async function downloadPiece(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  try {
    return await fetchPiece(url, signal);
  } catch (error) {
    // The storage may not list the Android app as a visitor; the phone's own network layer does not need that.
    if (!native || !(error instanceof TypeError) || !navigator.onLine) throw error;
    const response = await CapacitorHttp.get({ url, responseType: "arraybuffer", connectTimeout: TIMEOUT_MS, readTimeout: 60_000 });
    signal.throwIfAborted();
    if (response.status === 403) throw new LinkExpired("The link has expired.");
    if (response.status !== 200 || typeof response.data !== "string") throw new Error("The video could not be loaded.");
    return fromBase64(response.data.replace(/\s/g, "")).buffer;
  }
}

/** Downloads a picture or animation. Uploaded files come through the server's short-lived link. */
export async function download(ref: string): Promise<Blob> {
  const url = ref.startsWith("media/") ? `${__API_ORIGIN__}/api/v1/app/${ref}`
    : ref.startsWith("chat/") ? `${__API_ORIGIN__}/api/v1/chat/files/${ref.slice(5)}` : ref;
  if (native) {
    const response = await CapacitorHttp.get({ url, responseType: "blob", connectTimeout: TIMEOUT_MS, readTimeout: TIMEOUT_MS });
    if (response.status !== 200 || typeof response.data !== "string") throw new Error("Download failed");
    const type = Object.entries(response.headers).find(([name]) => name.toLowerCase() === "content-type")?.[1] ?? "";
    const bytes = Uint8Array.from(atob(response.data.replace(/\s/g, "")), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type });
  }
  const response = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error("Download failed");
  return response.blob();
}
