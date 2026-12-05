import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryBackend } from "../js/platform/storage-backends.js";
import { setStorageBackend } from "../js/storage.js";
import { cleanIpadSettings, loadAppSettings, saveAppSettings } from "../ipad/settings.js";

test("ipad settings default to keeping the screen awake", () => {
  assert.deepEqual(cleanIpadSettings(undefined), { keepAwake: true });
  assert.deepEqual(cleanIpadSettings({ keepAwake: false, extra: 1 }), { keepAwake: false });
  assert.deepEqual(cleanIpadSettings({ keepAwake: "no" }), { keepAwake: true });
});

test("app settings force Luna and persist the ipad field next to the shared settings", async () => {
  const backend = createMemoryBackend();
  setStorageBackend(backend);
  let settings = await loadAppSettings(backend);
  assert.equal(settings.avatarMode, "true-man");
  assert.deepEqual(settings.ipad, { keepAwake: true });

  settings = await saveAppSettings({ ...settings, apiKey: " key ", avatarMode: "vrm", ipad: { keepAwake: false } }, backend);
  assert.equal(settings.apiKey, "key");
  assert.equal(settings.avatarMode, "true-man");

  const reloaded = await loadAppSettings(backend);
  assert.equal(reloaded.apiKey, "key");
  assert.deepEqual(reloaded.ipad, { keepAwake: false });

  // A later save that only changes a shared field keeps the ipad field.
  await saveAppSettings({ ...reloaded, conversationMode: "companion" }, backend);
  assert.deepEqual((await loadAppSettings(backend)).ipad, { keepAwake: false });
});
