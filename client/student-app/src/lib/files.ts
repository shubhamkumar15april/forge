import { useEffect, useState } from "react";
import type { AppContent } from "@/lib/student-app/config";
import { isBuiltInAnimation } from "@/lib/student-app/config";
import { download } from "./api";
import { db } from "./db";

/**
 * Pictures and animations the admin added, kept on the phone so they show
 * offline. Each file is downloaded once; files no longer used are removed.
 */
const objectUrls = new Map<string, string>();
const running = new Map<string, Promise<string>>();
let persist = true;

/** Preview mode shows drafts and must not leave files behind. */
export function keepFiles(value: boolean) { persist = value; }

async function load(ref: string): Promise<string> {
  const saved = persist ? await db.get<Blob>("files", ref).catch(() => undefined) : undefined;
  const blob = saved ?? await download(ref);
  if (!saved && persist) await db.set("files", ref, blob).catch(() => undefined);
  const url = URL.createObjectURL(blob);
  objectUrls.set(ref, url);
  return url;
}

export function fileUrl(ref: string): Promise<string> {
  const ready = objectUrls.get(ref);
  if (ready) return Promise.resolve(ready);
  let job = running.get(ref);
  if (!job) {
    job = load(ref).finally(() => running.delete(ref));
    running.set(ref, job);
  }
  return job;
}

/** A URL for `ref`, or undefined while loading and null when it cannot be shown. */
export function useFile(ref: string | null): string | null | undefined {
  const [result, setResult] = useState<{ ref: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!ref) return;
    let active = true;
    fileUrl(ref).then(
      (url) => { if (active) setResult({ ref, url }); },
      // Other sites often refuse downloads but still allow showing the picture directly.
      () => { if (active) setResult({ ref, url: ref.startsWith("https://") ? ref : null }); },
    );
    return () => { active = false; };
  }, [ref]);
  if (!ref) return null;
  return objectUrls.get(ref) ?? (result?.ref === ref ? result.url : undefined);
}

export function contentRefs(content: AppContent): string[] {
  const refs = [
    ...content.banners.flatMap((b) => [b.imageRef, b.animationRef]),
    ...content.events.flatMap((e) => [e.imageRef, e.animationRef]),
    ...content.items.map((i) => i.imageRef),
    ...content.courses.map((c) => c.imageRef),
    content.settings.motion.opening, content.settings.motion.celebrate,
  ];
  return [...new Set(refs.filter((ref): ref is string => Boolean(ref) && !isBuiltInAnimation(ref as string)))];
}

/** After an update: fetch new files ahead of time and drop the ones nothing uses. */
export async function syncFiles(content: AppContent): Promise<void> {
  const wanted = new Set(contentRefs(content));
  for (const key of await db.keys("files")) {
    // Pictures sent in a chat are looked after by the chat (keepChatFiles).
    if (wanted.has(key) || key.startsWith("chat/")) continue;
    await db.delete("files", key);
    const url = objectUrls.get(key);
    if (url) URL.revokeObjectURL(url);
    objectUrls.delete(key);
  }
  for (const ref of wanted) await fileUrl(ref).catch(() => undefined);
}

export async function clearFiles(): Promise<void> {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url);
  objectUrls.clear();
  await db.clear("files");
}

/** Drops a group's saved pictures once its saved messages no longer show them. */
export async function keepChatFiles(groupId: string, refs: string[]): Promise<void> {
  const wanted = new Set(refs);
  for (const key of await db.keys("files")) {
    // Chat files are named chat/<branch>/<group>/<file>.
    const [folder, , group] = key.split("/");
    if (folder !== "chat" || group !== groupId || wanted.has(key)) continue;
    await db.delete("files", key);
    const url = objectUrls.get(key);
    if (url) URL.revokeObjectURL(url);
    objectUrls.delete(key);
  }
}
