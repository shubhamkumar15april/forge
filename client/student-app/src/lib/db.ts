/** A tiny IndexedDB key-value store. Everything the app needs offline lives here. */
type StoreName = "state" | "files";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("forge-student", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
      request.result.createObjectStore("files");
    };
    request.onsuccess = () => {
      // iPhones may close the connection in the background; open a new one next time.
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error ?? new Error("Storage is not available.")); };
  });
  return opening;
}

async function run<T>(name: StoreName, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const request = work(tx.objectStore(name));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("Could not use storage."));
  });
}

export const db = {
  get: <T,>(name: StoreName, key: string) => run<T | undefined>(name, "readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
  set: (name: StoreName, key: string, value: unknown) => run(name, "readwrite", (s) => s.put(value, key)),
  delete: (name: StoreName, key: string) => run(name, "readwrite", (s) => s.delete(key)),
  keys: (name: StoreName) => run(name, "readonly", (s) => s.getAllKeys()).then((keys) => keys.map(String)),
  clear: (name: StoreName) => run(name, "readwrite", (s) => s.clear()),
};
