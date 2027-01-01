import { colorContrast, type ResolvedForgeTheme, type ThemeColors } from "./appearance";

/**
 * Turns a logo into theme colours, entirely in the browser.
 *
 * 1. `extractLogoSeeds` reads RGBA pixels (from a small canvas copy of the logo),
 *    ignores transparent, near-white, near-black and grey pixels, groups the rest by
 *    hue and returns up to three seed colours, most prominent first.
 * 2. `logoThemeTokens` builds a full light or dark theme from one seed: accent,
 *    hover, text, backdrop glows and lightly tinted surfaces, with text contrast
 *    kept at WCAG AA (4.5:1) or better.
 */

type Hsl = { h: number; s: number; l: number };

export function hexToHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s: s * 100, l: l * 100 };
}

export function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const light = Math.min(100, Math.max(0, l)) / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hue = ((h % 360) + 360) % 360;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
      : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Picks up to `max` distinct seed colours from RGBA pixel data.
 * Logos that are only black, white or grey return one neutral seed.
 */
export function extractLogoSeeds(pixels: ArrayLike<number>, max = 3): string[] {
  const buckets = new Map<number, { weight: number; r: number; g: number; b: number }>();
  let neutral = { weight: 0, r: 0, g: 0, b: 0 };
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const a = pixels[i + 3]!;
    if (a < 128) continue;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const { h, s, l } = hexToHsl(hex);
    if (l > 94 || l < 6) continue;
    if (s < 18 || l > 88 || l < 12) {
      neutral = { weight: neutral.weight + 1, r: neutral.r + r, g: neutral.g + g, b: neutral.b + b };
      continue;
    }
    const key = Math.floor(h / 15);
    const bucket = buckets.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    // Saturated, mid-light pixels say more about a brand than pale ones.
    const weight = (s / 100) * (1 - Math.abs(l - 50) / 60);
    buckets.set(key, { weight: bucket.weight + weight, r: bucket.r + r * weight, g: bucket.g + g * weight, b: bucket.b + b * weight });
  }
  const ranked = [...buckets.values()]
    .filter((bucket) => bucket.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map((bucket) => {
      const avg = [bucket.r, bucket.g, bucket.b].map((v) => Math.round(v / bucket.weight));
      return `#${avg.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    });
  const total = [...buckets.values()].reduce((sum, bucket) => sum + bucket.weight, 0);
  const seeds: string[] = [];
  for (const candidate of ranked) {
    const hue = hexToHsl(candidate).h;
    if (seeds.every((seed) => hueDistance(hexToHsl(seed).h, hue) >= 30)) seeds.push(candidate);
    if (seeds.length >= max) break;
  }
  // Drop specks: a secondary colour must carry at least 6% of the colour weight.
  const significant = seeds.filter((seed, index) => {
    if (index === 0) return true;
    const key = Math.floor(hexToHsl(seed).h / 15);
    return (buckets.get(key)?.weight ?? 0) >= total * 0.06;
  });
  if (significant.length) return significant;
  if (neutral.weight > 0) {
    const avg = [neutral.r, neutral.g, neutral.b].map((v) => Math.round(v / neutral.weight));
    return [`#${avg.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`];
  }
  return [];
}

/** Moves lightness until `text` reaches `ratio` contrast with `background`. */
function ensureContrast(h: number, s: number, l: number, background: string, ratio: number, direction: 1 | -1): string {
  let light = l;
  let hex = hslToHex(h, s, light);
  for (let i = 0; i < 60 && colorContrast(hex, background) < ratio; i += 1) {
    light += direction * 1.5;
    if (light <= 0 || light >= 100) break;
    hex = hslToHex(h, s, light);
  }
  return hex;
}

export function logoThemeTokens(seed: string, mode: ResolvedForgeTheme, secondary?: string): ThemeColors {
  const { h, s: rawS } = hexToHsl(seed);
  const neutral = rawS < 18;
  const s = neutral ? 8 : Math.min(88, Math.max(48, rawS));
  const h2 = secondary ? hexToHsl(secondary).h : (h + 40) % 360;
  const tint = neutral ? 4 : 1;

  if (mode === "light") {
    const canvas = hslToHex(h, 32 / tint, 95);
    const surface = "#FFFFFF";
    const subtle = hslToHex(h, 26 / tint, 93);
    const accent = ensureContrast(h, s, 45, surface, 4.5, -1);
    const { l: accentL } = hexToHsl(accent);
    return {
      "bg-canvas": canvas,
      "backdrop-primary": hslToHex(h, Math.min(90, s + 10) / tint, 82),
      "backdrop-secondary": hslToHex(h2, 80 / tint, 86),
      "bg-sidebar": surface,
      "bg-surface": surface,
      "bg-subtle": subtle,
      "bg-hover": hslToHex(h, 24 / tint, 89),
      border: hslToHex(h, 20 / tint, 87),
      "border-strong": hslToHex(h, 16 / tint, 79),
      accent,
      "accent-hover": hslToHex(h, s, Math.max(10, accentL - 8)),
      "accent-ink": colorContrast(accent, "#FFFFFF") >= 4.5 ? "#FFFFFF" : "#000000",
      "accent-text": ensureContrast(h, s, accentL - 2, subtle, 4.5, -1),
      "accent-tint": accent,
      chart: accent,
    };
  }

  const canvas = hslToHex(h, 24 / tint, 8);
  const surface = hslToHex(h, 20 / tint, 13);
  const subtle = hslToHex(h, 18 / tint, 18);
  const accent = ensureContrast(h, s, 80, surface, 7, 1);
  const { l: accentL } = hexToHsl(accent);
  return {
    "bg-canvas": canvas,
    "backdrop-primary": hslToHex(h, Math.min(70, s) / tint, 40),
    "backdrop-secondary": hslToHex(h2, 55 / tint, 30),
    "bg-sidebar": hslToHex(h, 22 / tint, 11),
    "bg-surface": surface,
    "bg-subtle": subtle,
    "bg-hover": hslToHex(h, 18 / tint, 24),
    border: hslToHex(h, 15 / tint, 27),
    "border-strong": hslToHex(h, 13 / tint, 37),
    accent,
    "accent-hover": hslToHex(h, s, Math.min(94, accentL + 7)),
    "accent-ink": hslToHex(h, 40 / tint, 10),
    "accent-text": ensureContrast(h, s, 78, subtle, 4.5, 1),
    "accent-tint": hslToHex(h, s, 60),
    chart: accent,
  };
}

type LoadedImage = { image: HTMLImageElement; width: number; height: number; release: () => void };

/** Loads PNG, JPEG, WebP or SVG files through an <img>, which every browser can decode. */
async function loadImage(source: Blob): Promise<LoadedImage> {
  const url = URL.createObjectURL(source);
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This file could not be read as an image.");
  }
  // SVGs without a size report 0; draw them at 512 px.
  const width = image.naturalWidth || 512;
  const height = image.naturalHeight || 512;
  return { image, width, height, release: () => URL.revokeObjectURL(url) };
}

/** Reads a logo file into a small canvas and returns its pixels (browser only). */
export async function readLogoPixels(source: Blob, size = 64): Promise<Uint8ClampedArray> {
  const bitmap = await loadImage(source);
  try {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas is not available in this browser.");
    context.drawImage(bitmap.image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  } finally {
    bitmap.release();
  }
}

/**
 * Shrinks a logo to at most `size` px and encodes it as WebP (PNG fallback) so it
 * stays tiny. Keeps transparency. Browser only.
 */
export async function compressLogo(source: Blob, size = 256, maxLength = 120_000): Promise<string> {
  const bitmap = await loadImage(source);
  try {
    for (const edge of [size, 192, 128, 96]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas is not available in this browser.");
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap.image, 0, 0, canvas.width, canvas.height);
      for (const type of ["image/webp", "image/png"]) {
        const url = canvas.toDataURL(type, 0.9);
        if (url.startsWith(`data:${type}`) && url.length <= maxLength) return url;
      }
    }
  } finally {
    bitmap.release();
  }
  throw new Error("This logo is too detailed to store. Try a simpler PNG or SVG export.");
}
