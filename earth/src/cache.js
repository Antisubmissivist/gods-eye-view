/**
 * Persistent IndexedDB cache for self-built GTA city blocks.
 *
 * Stores downloaded 1.1 km urban vector blocks (buildings, roads, rails,
 * water, parks, trees) permanently in the visitor's browser so revisiting any
 * city renders at 60 fps with zero network wait and zero blurry mush.
 */
const DB_NAME = 'gev-gta-blocks';
const STORE = 'blocks';
const VERSION = 1;
const MAX_BLOCKS = 120;

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ??= new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

export async function readBlock(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result?.data ?? null);
    req.onerror = () => resolve(null);
  });
}

export async function saveBlock(key, data) {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.put({ key, savedAt: Date.now(), data });
    const keysReq = store.getAllKeys();
    keysReq.onsuccess = () => {
      const all = keysReq.result ?? [];
      if (all.length > MAX_BLOCKS) {
        for (const old of all.slice(0, all.length - MAX_BLOCKS))
          store.delete(old);
      }
    };
  } catch {
    // Private browsing or quota full: keep running smoothly in memory.
  }
}
