import type { PushApi } from "@/lib/push-client";
import { api } from "./api";

/** The part of the site this app's service worker looks after. */
export const APP_SCOPE = "/app/";

/** Alerts for the iPhone and browser version. The Android app would need Google's Firebase, which is not set up. */
export const push: PushApi = {
  key: async () => (await api<{ publicKey: string }>("GET", "/push/key")).publicKey,
  save: (device) => api("POST", "/push/subscriptions", device),
  remove: (endpoint) => api("POST", "/push/subscriptions/remove", { endpoint }),
};
