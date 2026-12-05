// Placeholder shell for step A. Step B replaces this with the real app (derived from sidepanel.js).
import { createIndexedDbBackend, createMemoryBackend } from "../js/platform/storage-backends.js";
import { setStorageBackend } from "../js/storage.js";

async function initStorage() {
  try {
    setStorageBackend(await createIndexedDbBackend());
    return true;
  } catch {
    setStorageBackend(createMemoryBackend());
    return false;
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

const persistent = await initStorage();
registerServiceWorker();
const status = document.getElementById("status");
status.textContent = persistent ? "PageAsk iPad 版建置中" : "PageAsk iPad 版建置中（無法保存資料）";
