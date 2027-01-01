import { useSyncExternalStore } from "react";
import { APP_SCREENS } from "@/lib/student-app/config";

export type Screen = (typeof APP_SCREENS)[number]["key"];
export interface Route { screen: Screen; id: string | null }

export function parseRoute(hash: string): Route {
  const [screen, id] = hash.replace(/^#\/?/, "").split("/");
  const known = APP_SCREENS.find((s) => s.key === screen)?.key ?? "home";
  return { screen: known, id: id ? decodeURIComponent(id) : null };
}

const subscribe = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};
export const useHash = () => useSyncExternalStore(subscribe, () => location.hash);

export const hrefFor = (screen: Screen, id?: string) => `#/${screen}${id ? `/${encodeURIComponent(id)}` : ""}`;

/** Where a menu line, banner or button leads. */
export function targetHref(target: string): { href: string; outside: boolean } {
  if (target.startsWith("screen:")) return { href: hrefFor(target.slice(7) as Screen), outside: false };
  if (target.startsWith("event:")) return { href: hrefFor("events", target.slice(6)), outside: false };
  return { href: target, outside: true };
}

/** One step back inside the app. False on the home screen, where back leaves the app. */
export function goBack(): boolean {
  const { screen, id } = parseRoute(location.hash);
  if (screen === "home" && !id) return false;
  location.hash = id ? hrefFor(screen) : hrefFor("home");
  return true;
}
