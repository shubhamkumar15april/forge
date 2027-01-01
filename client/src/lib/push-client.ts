/** Turns alerts on or off for this browser. Used by the staff portal and the student app. */
export type PushState = "unsupported" | "blocked" | "off" | "on";
/** The two calls each app makes in its own way. */
export interface PushApi {
  key: () => Promise<string>;
  save: (device: { endpoint: string; p256dh: string; auth: string }) => Promise<unknown>;
  remove: (endpoint: string) => Promise<unknown>;
}

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const text = (buffer: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(buffer ?? new ArrayBuffer(0)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

const registration = async (scope: string) => (await navigator.serviceWorker.getRegistration(scope)) ?? null;

export async function pushState(scope: string): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const worker = await registration(scope);
  if (!worker) return "unsupported";
  return Notification.permission === "granted" && (await worker.pushManager.getSubscription()) ? "on" : "off";
}

/** Must run from a tap: browsers only show their permission question then. */
export async function turnPushOn(scope: string, api: PushApi): Promise<PushState> {
  if (!supported()) return "unsupported";
  if ((await Notification.requestPermission()) !== "granted") return Notification.permission === "denied" ? "blocked" : "off";
  const worker = await registration(scope);
  if (!worker) return "unsupported";
  const applicationServerKey = bytes(await api.key());
  let device = await worker.pushManager.getSubscription();
  // A subscription made with an older server key can never receive anything.
  if (device && text(device.options.applicationServerKey) !== text(applicationServerKey.buffer)) {
    await device.unsubscribe();
    device = null;
  }
  device ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  await api.save({ endpoint: device.endpoint, p256dh: text(device.getKey("p256dh")), auth: text(device.getKey("auth")) });
  return "on";
}

/** Also run before signing out, so the next person on a shared computer never gets this one's alerts. */
export async function turnPushOff(scope: string, api: PushApi): Promise<PushState> {
  const device = await (await registration(scope))?.pushManager.getSubscription();
  if (device) {
    await api.remove(device.endpoint).catch(() => undefined);
    await device.unsubscribe();
  }
  return "off";
}

type Fetch = <T>(path: string, options?: { method?: string; body?: unknown }) => Promise<{ data: T }>;

/** The staff portal's calls. */
export const pushApi = (apiFetch: Fetch): PushApi => ({
  key: async () => (await apiFetch<{ publicKey: string }>("/api/v1/push/key")).data.publicKey,
  save: (device) => apiFetch("/api/v1/push/subscriptions", { method: "POST", body: device }),
  remove: (endpoint) => apiFetch("/api/v1/push/subscriptions/remove", { method: "POST", body: { endpoint } }),
});
