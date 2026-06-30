// Shared IndexedDB connection for the app: a "generations" store (gallery images) and a
// "projects" store (saved project state). Both modules open the same DB at one version.

const DB_NAME = "flatlay";
const VERSION = 3;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        const gens = d.objectStoreNames.contains("generations")
          ? req.transaction!.objectStore("generations")
          : d.createObjectStore("generations", { keyPath: "id" });
        if (!gens.indexNames.contains("projectId")) gens.createIndex("projectId", "projectId");
        if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return (await openDb()).transaction(name, mode).objectStore(name);
}
