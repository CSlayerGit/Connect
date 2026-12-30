// Tiny promise wrapper over one IndexedDB object store used as a key-value map.
const DB_NAME = 'connect';
const STORE = 'kv';
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error('indexedDB blocked')); };
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('indexedDB transaction aborted'));
  });
}

export const idbGet = <T>(key: string) => tx<T>('readonly', (s) => s.get(key) as IDBRequest<T>);
export const idbSet = (key: string, value: unknown) => tx('readwrite', (s) => { s.put(value, key); }) as Promise<void>;
export const idbDel = (key: string) => tx('readwrite', (s) => { s.delete(key); }) as Promise<void>;
export const idbClear = () => tx('readwrite', (s) => { s.clear(); }) as Promise<void>;
