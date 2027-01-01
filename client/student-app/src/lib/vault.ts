import { registerPlugin } from "@capacitor/core";
import { importKey } from "@/lib/courses/cipher";
import { fromBase64 } from "@/lib/courses/shared";
import { isNative } from "./native";

/** Android's own key store (android/app/src/main/java/.../CourseVaultPlugin.java). */
interface CourseVault {
  seal: (input: { value: string }) => Promise<{ value: string }>;
  open: (input: { value: string }) => Promise<{ value: string }>;
  forget: () => Promise<void>;
  secure: (input: { on: boolean }) => Promise<void>;
}
const vault = registerPlugin<CourseVault>("CourseVault");

/**
 * The key of a saved lesson, locked. On Android it is encrypted with a key that
 * never leaves the phone's key store. Browsers and iPhones have no such store for
 * web apps; there the browser keeps a key that scripts can use but not read.
 */
export type LockedKey = { sealed: string } | { key: CryptoKey };

export async function lockKey(raw: string): Promise<LockedKey> {
  return isNative ? { sealed: (await vault.seal({ value: raw })).value } : { key: await importKey(fromBase64(raw), "decrypt") };
}
export async function unlockKey(locked: LockedKey): Promise<CryptoKey> {
  return "key" in locked ? locked.key : importKey(fromBase64((await vault.open({ value: locked.sealed })).value), "decrypt");
}
export const forgetKeys = async () => { if (isNative) await vault.forget(); };

/** No screenshots or screen recording while a lesson is on the screen. Only Android can do this. */
export const guardScreen = (on: boolean) => { if (isNative) void vault.secure({ on }).catch(() => undefined); };
