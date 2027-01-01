"use client";

/**
 * The folder on this computer where recordings are kept. The person picks it once; the browser
 * remembers it (IndexedDB) and asks again before writing. Nothing here is ever uploaded.
 */
interface FolderHandle extends FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemHandle>;
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
}
type Picker = (options: { id: string; mode: "readwrite"; startIn: "videos" }) => Promise<FolderHandle>;
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Chrome and Edge on a computer. Other browsers save to the Downloads folder at the end. */
export const canChooseFolder = () => typeof window !== "undefined" && typeof picker() === "function";

function store<T>(mode: IDBTransactionMode, work: (rows: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("forge-recordings", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onerror = () => reject(open.error ?? new Error("Storage is not available."));
    open.onsuccess = () => {
      const request = work(open.result.transaction("handles", mode).objectStore("handles"));
      request.onsuccess = () => { resolve(request.result); open.result.close(); };
      request.onerror = () => { reject(request.error ?? new Error("Storage is not available.")); open.result.close(); };
    };
  });
}

export async function savedFolder(): Promise<FolderHandle | null> {
  if (!canChooseFolder()) return null;
  return await store<FolderHandle | undefined>("readonly", (rows) => rows.get("folder")).catch(() => undefined) ?? null;
}
/** Shows the computer's folder window. Null when the person closes it. */
export async function chooseFolder(): Promise<FolderHandle | null> {
  try {
    const folder = await picker()!({ id: "forge-recordings", mode: "readwrite", startIn: "videos" });
    await store("readwrite", (rows) => rows.put(folder, "folder")).catch(() => undefined);
    return folder;
  } catch (error) {
    if ((error as { name?: string }).name === "AbortError") return null;
    throw new Error("This folder can't be used. Choose another one, such as a new folder in Videos.");
  }
}
/** Needs a click when the browser wants to ask again. */
export async function mayWrite(folder: FolderHandle, ask: boolean): Promise<boolean> {
  if (await folder.queryPermission({ mode: "readwrite" }) === "granted") return true;
  return ask && await folder.requestPermission({ mode: "readwrite" }) === "granted";
}

export function recordingName(title: string, at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  // Characters Windows does not allow in a file name.
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/\.+$/, "").slice(0, 80) || "Live class";
  return `${clean} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}-${two(at.getMinutes())}`;
}
export async function newFile(folder: FolderHandle, name: string): Promise<FileSystemFileHandle> {
  for (let n = 1; ; n += 1) {
    const full = `${name}${n > 1 ? ` (${n})` : ""}.mp4`;
    const taken = await folder.getFileHandle(full).then(() => true, () => false);
    if (!taken) return folder.getFileHandle(full, { create: true });
  }
}

export interface Recording { name: string; size: number; at: number; open: () => Promise<File>; remove: () => Promise<void> }
export async function listRecordings(folder: FolderHandle): Promise<Recording[]> {
  const found: Recording[] = [];
  for await (const entry of folder.values()) {
    if (entry.kind !== "file" || !entry.name.toLowerCase().endsWith(".mp4")) continue;
    const handle = entry as FileSystemFileHandle;
    const file = await handle.getFile();
    found.push({ name: entry.name, size: file.size, at: file.lastModified, open: () => handle.getFile(), remove: () => folder.removeEntry(entry.name) });
  }
  return found.sort((a, b) => b.at - a.at);
}
export type RecordingFolder = FolderHandle;
