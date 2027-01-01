import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Cloudflare Workers throw on `redirect: "error"` before the request leaves. Node accepts it, so only the live site breaks.
describe("server fetch calls", () => {
  it("never ask for redirect \"error\"", () => {
    const root = join(process.cwd(), "src/server");
    const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => /redirect\s*:\s*["'`]error["'`]/.test(readFileSync(join(root, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
