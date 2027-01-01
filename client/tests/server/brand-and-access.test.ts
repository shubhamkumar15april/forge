// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { brandInput, type Brand } from "@/server/features/branding";
import {
  ACCESS_SECTION_KEYS,
  canOpenSection,
  normalizeSectionAccess,
  sectionForApiPath,
  sectionForHref,
} from "@/lib/access/sections";
import { colorContrast } from "@/lib/theme/appearance";
import { extractLogoSeeds, hexToHsl, logoThemeTokens } from "@/lib/theme/logo-palette";
import { resolveThemeOverrides } from "@/lib/customization/preferences";

const current: Brand = {
  name: "Forge", shortName: "Forge", tagline: "Dance, in motion", logoDataUrl: null, palette: [], version: 1, updatedAt: "",
};

function pixels(colors: [number, number, number, number, number][]): Uint8ClampedArray {
  const out: number[] = [];
  for (const [r, g, b, a, count] of colors) for (let i = 0; i < count; i += 1) out.push(r, g, b, a);
  return new Uint8ClampedArray(out);
}

describe("Brand settings input", () => {
  it("renames the academy and derives the short name", () => {
    const next = brandInput({ name: "  Nritya Kala Academy  " }, current);
    expect(next.name).toBe("Nritya Kala Academy");
    expect(next.shortName).toBe("Nritya Kala Academy");
  });

  it("accepts small raster data URLs and rejects SVG or oversized logos", () => {
    const ok = brandInput({ logoDataUrl: "data:image/webp;base64,UklGRg==", palette: ["#aa3355"] }, current);
    expect(ok.logoDataUrl).toMatch(/^data:image\/webp/);
    expect(ok.palette).toEqual(["#AA3355"]);
    expect(() => brandInput({ logoDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }, current)).toThrow(/PNG, JPEG or WebP/);
    expect(() => brandInput({ logoDataUrl: `data:image/png;base64,${"A".repeat(140_000)}` }, current)).toThrow();
    expect(() => brandInput({ palette: ["red"] }, current)).toThrow(/hex/);
  });

  it("clears the palette when the logo is removed", () => {
    const withLogo = { ...current, logoDataUrl: "data:image/png;base64,AAAA", palette: ["#112233"] };
    expect(brandInput({ logoDataUrl: null }, withLogo).palette).toEqual([]);
  });

  it("serves branding publicly and lets only owners change it", () => {
    const get = routes.find((r) => r.method === "GET" && r.path === "/branding");
    const put = routes.find((r) => r.method === "PUT" && r.path === "/branding");
    expect(get?.access).toBe("public");
    expect(put?.access).toEqual(["owner"]);
    expect(routes.find((r) => r.path === "/users/{id}/sections")?.access).toEqual(["owner"]);
  });
});

describe("Section access", () => {
  it("maps API paths and pages to sections", () => {
    expect(sectionForApiPath("/members/{id}")).toBe("members");
    expect(sectionForApiPath("/invoices")).toBe("billing");
    expect(sectionForApiPath("/integrations/biometrics")).toBe("settings");
    expect(sectionForApiPath("/session")).toBeNull();
    expect(sectionForApiPath("/branding")).toBeNull();
    expect(sectionForHref("/members/42/history")).toBe("members");
    expect(sectionForHref("/billing/invoices/9")).toBe("billing");
    expect(sectionForHref("/overview")).toBeNull();
  });

  it("guards every routed API path that a section lists", () => {
    const routed = new Set(routes.map((r) => r.path.split("/")[1]));
    for (const segment of ["members", "invoices", "payments", "plans", "trainers", "users", "settings", "integrations"]) {
      expect(routed.has(segment)).toBe(true);
    }
  });

  it("narrows non-owners only", () => {
    expect(canOpenSection("manager", ["members"], "billing")).toBe(false);
    expect(canOpenSection("manager", ["members"], "members")).toBe(true);
    expect(canOpenSection("manager", null, "billing")).toBe(true);
    expect(canOpenSection("owner", [], "billing")).toBe(true);
    expect(canOpenSection("reception", [], null)).toBe(true);
  });

  it("drops unknown section keys", () => {
    expect(normalizeSectionAccess(["members", "nope", "members"])).toEqual(["members"]);
    expect(normalizeSectionAccess(null)).toBeNull();
    expect(ACCESS_SECTION_KEYS).toContain("staff");
  });
});

describe("Logo palette", () => {
  it("finds the dominant brand colour and ignores white and transparent pixels", () => {
    const seeds = extractLogoSeeds(pixels([
      [255, 255, 255, 255, 500],
      [0, 0, 0, 0, 500],
      [200, 30, 90, 255, 300],
      [20, 120, 200, 255, 80],
    ]));
    expect(seeds.length).toBe(2);
    expect(Math.round(hexToHsl(seeds[0]!).h)).toBeGreaterThan(320);
    expect(Math.round(hexToHsl(seeds[1]!).h)).toBeGreaterThan(190);
  });

  it("returns a neutral seed for black-and-grey logos", () => {
    const seeds = extractLogoSeeds(pixels([[60, 60, 60, 255, 100], [255, 255, 255, 255, 100]]));
    expect(seeds).toHaveLength(1);
    expect(hexToHsl(seeds[0]!).s).toBeLessThan(5);
  });

  it.each(["#C81E5A", "#F2C200", "#1478C8", "#2E7D32", "#444444"])("builds readable light and dark themes from %s", (seed) => {
    const light = logoThemeTokens(seed, "light");
    const dark = logoThemeTokens(seed, "dark");
    expect(colorContrast(light["accent-ink"]!, light.accent!)).toBeGreaterThanOrEqual(4.5);
    expect(colorContrast(light["accent-text"]!, light["bg-subtle"]!)).toBeGreaterThanOrEqual(4.5);
    expect(colorContrast(dark["accent-ink"]!, dark.accent!)).toBeGreaterThanOrEqual(4.5);
    expect(colorContrast(dark["accent-text"]!, dark["bg-subtle"]!)).toBeGreaterThanOrEqual(4.5);
    // Backgrounds are tinted toward the logo hue rather than left grey.
    if (hexToHsl(seed).s > 20) {
      expect(Math.abs(hexToHsl(light["bg-canvas"]!).h - hexToHsl(seed).h)).toBeLessThan(20);
    }
  });

  it("uses logo colours for the logo preset and falls back when there is no logo", () => {
    expect(resolveThemeOverrides("logo", "dark", {}, [])).toEqual({});
    const themed = resolveThemeOverrides("logo", "light", {}, ["#C81E5A"]);
    expect(themed.accent).toBeDefined();
    expect(resolveThemeOverrides("logo", "light", { accent: "#000000" }, ["#C81E5A"]).accent).toBe("#000000");
  });
});
