// Storage backends: { get(area, key), set(area, key, value), remove(area, key), onChange?(listener) }.
// area is "local" (persistent) or "session" (cleared when the app or browser session ends).
// This is the only shared module allowed to touch chrome.* (the Chrome backend below).

export function createChromeBackend(chromeApi = globalThis.chrome) {
  const areaOf = (area) => (area === "session" ? chromeApi.storage.session : chromeApi.storage.local);
  return {
    async get(area, key) {
      const stored = await areaOf(area).get(key);
      return stored[key];
    },
    async set(area, key, value) {
      await areaOf(area).set({ [key]: value });
    },
    async remove(area, key) {
      await areaOf(area).remove(key);
    },
    onChange(listener) {
      const handler = (changes, areaName) => {
        if (areaName !== "local" && areaName !== "session") return;
        for (const [key, change] of Object.entries(changes)) {
          listener({ area: areaName, key, newValue: change.newValue });
        }
      };
      chromeApi.storage.onChanged.addListener(handler);
      return () => chromeApi.storage.onChanged.removeListener(handler);
    },
  };
}

export function createMemoryBackend() {
  const maps = { local: new Map(), session: new Map() };
  const listeners = new Set();
  const mapOf = (area) => (area === "session" ? maps.session : maps.local);
  const emit = (area, key, newValue) => {
    for (const listener of [...listeners]) listener({ area, key, newValue });
  };
  return {
    async get(area, key) {
      const map = mapOf(area);
      return map.has(key) ? structuredClone(map.get(key)) : undefined;
    },
    async set(area, key, value) {
      mapOf(area).set(key, structuredClone(value));
      emit(area, key, value);
    },
    async remove(area, key) {
      mapOf(area).delete(key);
      emit(area, key, undefined);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

const STORE_NAME = "kv";

// Resolves once the database is open. Rejects when IndexedDB is unavailable so callers can fall back to memory.
export async function createIndexedDbBackend({
  dbName = "pageask",
  indexedDB = globalThis.indexedDB,
} = {}) {
  if (!indexedDB) throw new Error("IndexedDB is not available");
  try {
    await globalThis.navigator?.storage?.persist?.();
  } catch {
    // Persistence is best effort.
  }
  const openRequest = indexedDB.open(dbName, 1);
  openRequest.onupgradeneeded = () => {
    if (!openRequest.result.objectStoreNames.contains(STORE_NAME)) {
      openRequest.result.createObjectStore(STORE_NAME);
    }
  };
  const db = await requestToPromise(openRequest);
  const session = new Map();
  const listeners = new Set();
  const emit = (area, key, newValue) => {
    for (const listener of [...listeners]) listener({ area, key, newValue });
  };
  const storageKey = (area, key) => `${area}:${key}`;
  return {
    async get(area, key) {
      if (area === "session") return session.has(key) ? structuredClone(session.get(key)) : undefined;
      const transaction = db.transaction(STORE_NAME, "readonly");
      return requestToPromise(transaction.objectStore(STORE_NAME).get(storageKey(area, key)));
    },
    async set(area, key, value) {
      if (area === "session") {
        session.set(key, structuredClone(value));
      } else {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(value, storageKey(area, key));
        await transactionDone(transaction);
      }
      emit(area, key, value);
    },
    async remove(area, key) {
      if (area === "session") {
        session.delete(key);
      } else {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).delete(storageKey(area, key));
        await transactionDone(transaction);
      }
      emit(area, key, undefined);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      db.close();
    },
  };
}
