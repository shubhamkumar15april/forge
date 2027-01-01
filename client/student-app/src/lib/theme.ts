import { useEffect, useState } from "react";
import type { ThemeChoice } from "@/lib/student-app/config";
import { hexToHsl, hslToHex, logoThemeTokens } from "@/lib/theme/logo-palette";

const DEFAULT_SEED = "#5B4FD6";
const THEME_KEY = "forge.student.theme";
const MOTION_KEY = "forge.student.still";

const read = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* private window */ }
};

/** What the student picked, or null while they follow the academy's default. */
export const savedTheme = (): ThemeChoice | null => {
  const value = read(THEME_KEY);
  return value === "light" || value === "dark" || value === "system" ? value : null;
};
export const saveTheme = (value: ThemeChoice) => write(THEME_KEY, value);

/** Colours the app from the academy's logo, the same way the staff portal does. */
export function applyTheme(palette: readonly string[], choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const mode = dark ? "dark" : "light";
  const root = document.documentElement;
  root.dataset.theme = mode;
  const tokens = logoThemeTokens(palette[0] ?? DEFAULT_SEED, mode, palette[1]);
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty(`--${name}`, value);
  // Plainer than the staff portal: an almost white page by day, so cards and banners carry the colour.
  const seed = hexToHsl(palette[0] ?? DEFAULT_SEED);
  const canvas = dark ? tokens["bg-canvas"]! : hslToHex(seed.h, Math.min(seed.s, 30), 97.5);
  root.style.setProperty("--bg-canvas", canvas);
  // Banner and opening backgrounds carry white text in both modes, so they stay dark.
  const { h, s } = seed;
  root.style.setProperty("--banner-1", hslToHex(h, Math.min(s, 78), 34));
  root.style.setProperty("--banner-2", hslToHex(palette[1] ? hexToHsl(palette[1]).h : h + 28, Math.min(s, 70), 24));
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", dark ? tokens["bg-surface"]! : "#FFFFFF");
  return mode;
}

// ---------- Reduced motion: the phone's setting, or the student's own switch ----------

const motionListeners = new Set<() => void>();
export const savedStill = () => read(MOTION_KEY) === "1";
export function saveStill(value: boolean) {
  write(MOTION_KEY, value ? "1" : "0");
  document.documentElement.dataset.still = String(value);
  for (const listener of motionListeners) listener();
}

export function useStill(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [still, setStill] = useState(() => savedStill() || matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setStill(savedStill() || media.matches);
    media.addEventListener("change", update);
    motionListeners.add(update);
    return () => { media.removeEventListener("change", update); motionListeners.delete(update); };
  }, []);
  return still;
}
