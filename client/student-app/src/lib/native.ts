import { App as NativeApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";

/** Android-only behaviour. In a browser every call here does nothing. */
export const isNative = Capacitor.isNativePlatform();

export function hideSplash() {
  if (isNative) void SplashScreen.hide().catch(() => undefined);
}

export function matchStatusBar(mode: "light" | "dark") {
  if (isNative) void StatusBar.setStyle({ style: mode === "dark" ? Style.Dark : Style.Light }).catch(() => undefined);
}

/** The phone's back button goes back inside the app and leaves it from the home screen. */
export function onBackButton(goBack: () => boolean): () => void {
  if (!isNative) return () => undefined;
  const handle = NativeApp.addListener("backButton", () => { if (!goBack()) void NativeApp.minimizeApp(); });
  return () => { void handle.then((h) => h.remove()); };
}

export function onResume(run: () => void): () => void {
  const visible = () => { if (document.visibilityState === "visible") run(); };
  document.addEventListener("visibilitychange", visible);
  const handle = isNative ? NativeApp.addListener("resume", run) : null;
  return () => {
    document.removeEventListener("visibilitychange", visible);
    void handle?.then((h) => h.remove());
  };
}
