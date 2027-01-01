import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import appConfig from "./app.config.json" with { type: "json" };

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Writes sw.js with the exact list of built files, so the whole app is stored on the phone. */
function serviceWorker(): Plugin {
  return {
    name: "forge-student-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const publicFiles = readdirSync(here("./public"), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`.slice(here("./public").length + 1).replaceAll("\\", "/"));
      const hash = createHash("sha256");
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => (a < b ? -1 : 1))) {
        hash.update(name).update(item.type === "chunk" ? item.code : item.source);
      }
      for (const name of publicFiles) hash.update(name).update(readFileSync(here(`./public/${name}`)));
      // index.html is stored under "./" because hosts may redirect the file name to the folder.
      // The video shrinking tools are large and only for people who send a video, so they are fetched when first needed.
      const files = ["./", ...Object.keys(bundle).filter((name) => name !== "index.html" && !name.startsWith("assets/video-")), ...publicFiles];
      const template = readFileSync(here("./src/sw.template.js"), "utf8");
      hash.update(template);
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: template
          .replace("__VERSION__", hash.digest("hex").slice(0, 12))
          .replace("[/* files */]", JSON.stringify(files)),
      });
    },
  };
}

/**
 * One app, two builds:
 * - `web` goes to client/public/app and is served at /app/ (the iPhone and browser version)
 * - `android` goes to client/android-web, which Capacitor copies into the Android app
 */
export default defineConfig(({ mode }) => {
  const android = mode === "android";
  return {
    root: here("."),
    base: android ? "/" : "/app/",
    plugins: [react(), ...(android ? [] : [serviceWorker()])],
    resolve: { alias: { "@": here("../src") } },
    css: { postcss: { plugins: [] } },
    define: {
      __BUILT_AT__: JSON.stringify(new Date().toISOString()),
      __API_ORIGIN__: JSON.stringify(android ? process.env.STUDENT_APP_API_ORIGIN?.trim() || appConfig.apiOrigin : ""),
    },
    build: {
      outDir: here(android ? "../android-web" : "../public/app"),
      emptyOutDir: true,
      target: ["chrome109", "safari16.4"],
      assetsInlineLimit: 0,
    },
    server: { port: 5174, proxy: { "/api": "http://localhost:3000" } },
  };
});
