import test from "node:test";
import assert from "node:assert/strict";

import {
  createChromeBackend,
  createIndexedDbBackend,
  createMemoryBackend,
} from "../js/platform/storage-backends.js";
import { detectCapabilities } from "../js/platform/capabilities.js";
import {
  clearSource,
  loadHistory,
  loadMemories,
  loadSettings,
  loadSource,
  saveHistory,
  saveMemories,
  saveSettings,
  saveSource,
  setStorageBackend,
} from "../js/storage.js";

// Minimal in-memory IndexedDB double: one database, object stores of out-of-line keys.
function createFakeIndexedDb() {
  const stores = new Map();
  const fire = (request, result) => queueMicrotask(() => {
    request.result = result;
    request.onsuccess?.();
  });
  const database = {
    objectStoreNames: { contains: (name) => stores.has(name) },
    createObjectStore: (name) => stores.set(name, new Map()),
    transaction(name) {
      const store = stores.get(name);
      const transaction = {};
      const finish = () => queueMicrotask(() => queueMicrotask(() => transaction.oncomplete?.()));
      transaction.objectStore = () => ({
        get(key) { const request = {}; fire(request, store.get(key)); return request; },
        put(value, key) { store.set(key, structuredClone(value)); const request = {}; fire(request, key); finish(); return request; },
        delete(key) { store.delete(key); const request = {}; fire(request, undefined); finish(); return request; },
      });
      return transaction;
    },
    close() {},
  };
  return {
    stores,
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
}

test("memory backend keeps local and session areas apart and clones values", async () => {
  const backend = createMemoryBackend();
  const seen = [];
  const stop = backend.onChange((change) => seen.push(change));
  const value = { a: 1 };
  await backend.set("local", "k", value);
  value.a = 2;
  assert.deepEqual(await backend.get("local", "k"), { a: 1 });
  assert.equal(await backend.get("session", "k"), undefined);
  await backend.set("session", "k", "s");
  assert.equal(await backend.get("session", "k"), "s");
  await backend.remove("local", "k");
  assert.equal(await backend.get("local", "k"), undefined);
  stop();
  await backend.set("local", "x", 1);
  assert.deepEqual(seen.map((change) => `${change.area}:${change.key}`), ["local:k", "session:k", "local:k"]);
});

test("storage functions round-trip through a memory backend", async () => {
  setStorageBackend(createMemoryBackend());
  assert.equal((await loadSettings()).apiKey, "");
  const saved = await saveSettings({ apiKey: " key ", voiceName: "Aoede" });
  assert.equal(saved.apiKey, "key");
  assert.deepEqual(await loadSettings(), saved);
  const memories = await saveMemories([{ content: "喜歡咖啡" }]);
  assert.deepEqual(await loadMemories(), memories);
  const history = await saveHistory([{ transcript: [{ role: "user", text: "嗨" }] }]);
  assert.deepEqual(await loadHistory(), history);
  assert.equal(await loadSource(), null);
  await saveSource({ title: "x" });
  assert.deepEqual(await loadSource(), { title: "x" });
  await clearSource();
  assert.equal(await loadSource(), null);
});

test("IndexedDB backend persists local values only and keeps session in memory", async () => {
  const fake = createFakeIndexedDb();
  const backend = await createIndexedDbBackend({ indexedDB: fake });
  await backend.set("local", "settings", { a: 1 });
  await backend.set("session", "source", { b: 2 });
  assert.deepEqual([...fake.stores.get("kv").keys()], ["local:settings"]);
  assert.deepEqual(await backend.get("local", "settings"), { a: 1 });
  assert.deepEqual(await backend.get("session", "source"), { b: 2 });

  const reopened = await createIndexedDbBackend({ indexedDB: fake });
  assert.deepEqual(await reopened.get("local", "settings"), { a: 1 });
  assert.equal(await reopened.get("session", "source"), undefined);
  await reopened.remove("local", "settings");
  assert.equal(await reopened.get("local", "settings"), undefined);
  await assert.rejects(createIndexedDbBackend({ indexedDB: null }));

  setStorageBackend(backend);
  const saved = await saveSettings({ apiKey: "k" });
  assert.deepEqual(await loadSettings(), saved);
  assert.ok(fake.stores.get("kv").has("local:pageAskSettings"));
  setStorageBackend(createMemoryBackend());
});

test("chrome backend maps areas onto chrome.storage", async () => {
  const makeArea = () => {
    const data = {};
    return {
      data,
      async get(key) { return key in data ? { [key]: data[key] } : {}; },
      async set(values) { Object.assign(data, values); },
      async remove(key) { delete data[key]; },
    };
  };
  const listeners = new Set();
  const fakeChrome = {
    storage: {
      local: makeArea(),
      session: makeArea(),
      onChanged: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
      },
    },
  };
  const backend = createChromeBackend(fakeChrome);
  await backend.set("local", "a", 1);
  await backend.set("session", "b", 2);
  assert.deepEqual(fakeChrome.storage.local.data, { a: 1 });
  assert.deepEqual(fakeChrome.storage.session.data, { b: 2 });
  assert.equal(await backend.get("local", "a"), 1);
  assert.equal(await backend.get("local", "missing"), undefined);
  await backend.remove("session", "b");
  assert.deepEqual(fakeChrome.storage.session.data, {});
  const seen = [];
  const stop = backend.onChange((change) => seen.push(change));
  for (const fn of listeners) fn({ a: { newValue: 5 } }, "local");
  assert.deepEqual(seen, [{ area: "local", key: "a", newValue: 5 }]);
  stop();
  assert.equal(listeners.size, 0);
});

test("detectCapabilities uses feature detection", () => {
  assert.deepEqual(detectCapabilities({ navigator: {} }), {
    displayMedia: false, wakeLock: false, clipboardRead: false, share: false, standalone: false,
  });
  const caps = detectCapabilities({
    navigator: {
      mediaDevices: { getDisplayMedia() {} },
      wakeLock: { request() {} },
      clipboard: { readText() {} },
      share() {},
      standalone: true,
    },
  });
  assert.equal(caps.displayMedia && caps.wakeLock && caps.clipboardRead && caps.share && caps.standalone, true);
  assert.equal(detectCapabilities({ navigator: {}, matchMedia: () => ({ matches: true }) }).standalone, true);
});
