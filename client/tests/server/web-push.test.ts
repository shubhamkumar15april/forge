// @vitest-environment node
import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createPushKeys, encryptPush, isPushTarget, pushAuthorization } from "@/server/platform/web-push";

const raw = (text: string) => Buffer.from(text, "base64url");
// The worked example in RFC 8291, Appendix A.
const device = {
  endpoint: "https://updates.push.services.mozilla.com/wpush/v2/example",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};

describe("Browser alerts", () => {
  it("encrypts exactly like the example in the standard", () => {
    const sender = { privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", publicKey: "" };
    expect(encryptPush(device, "When I grow up, I want to be a watermelon", raw("DGv6ra1nlYgDCS1FRnbzlw"), sender).toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("signs each call for the push service it goes to", () => {
    const keys = createPushKeys();
    const now = Date.parse("2026-12-28T10:00:00Z");
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(pushAuthorization(keys, device.endpoint, "https://forge.example", now))!;
    const [head, claims, signature] = token!.split(".");
    expect(JSON.parse(raw(claims!).toString())).toEqual({ aud: "https://updates.push.services.mozilla.com", exp: now / 1000 + 12 * 3600, sub: "https://forge.example" });
    const point = raw(key!);
    const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, raw(signature!))).toBe(true);
  });

  it("only ever calls the browsers' own push services", () => {
    expect(isPushTarget(device)).toBe(true);
    for (const endpoint of ["https://evil.example/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x"]) {
      expect(isPushTarget({ ...device, endpoint })).toBe(false);
    }
    expect(isPushTarget({ ...device, auth: "short" })).toBe(false);
  });
});
