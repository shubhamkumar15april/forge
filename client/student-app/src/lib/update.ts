import { useEffect, useState } from "react";
import { isNative } from "./native";
import { isPreview } from "./mode";

function switchTo(worker: ServiceWorker) {
  navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
  worker.postMessage({ type: "SKIP_WAITING" });
}

/**
 * The old worker only steps aside once it has nothing left to send, so let the
 * app finish opening first. False when the student has already started using it.
 */
const quiet = async (): Promise<boolean> => {
  let used = false;
  for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, () => { used = true; }, { once: true });
  if (document.readyState !== "complete") await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  return !used;
};

/** Registers the service worker and returns a function that switches to a new version, when there is one. */
export function useAppUpdate(): (() => void) | null {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (isNative || isPreview() || !import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then((registration) => {
      // Found on an earlier visit: switch while the app is only just opening, or offer it.
      if (registration.waiting && navigator.serviceWorker.controller) {
        const found = registration.waiting;
        void quiet().then((still) => (still ? switchTo(found) : setWaiting(found)));
      }
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) setWaiting(worker);
        });
      });
    }).catch(() => undefined);
    // Ask the browser not to clear the saved data when the phone runs low on space.
    void navigator.storage?.persist?.().catch(() => undefined);
  }, []);
  if (!waiting) return null;
  return () => switchTo(waiting);
}
