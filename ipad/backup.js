import { cleanHistory, cleanMemories } from "../js/storage.js";
import { applyIpadDefaults } from "./settings.js";

export const BACKUP_TYPE = "pageask-backup";
export const BACKUP_VERSION = 1;
const KEY_FIELDS = ["apiKey", "tavilyApiKey", "mapsApiKey"];

export function createBackup({ settings, memories, history }, { includeKeys = false, now = new Date() } = {}) {
  const cleaned = applyIpadDefaults(settings, settings?.ipad);
  if (!includeKeys) for (const field of KEY_FIELDS) cleaned[field] = "";
  return {
    type: BACKUP_TYPE,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    includesKeys: Boolean(includeKeys),
    settings: cleaned,
    memories: cleanMemories(memories),
    history: cleanHistory(history),
  };
}

// 驗證並清理備份內容；格式不符丟出繁體中文錯誤。
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? ""));
  } catch {
    throw new Error("備份檔不是有效的 JSON。");
  }
  if (!data || typeof data !== "object" || data.type !== BACKUP_TYPE) {
    throw new Error("這不是 PageAsk 備份檔。");
  }
  if (data.version !== BACKUP_VERSION) {
    throw new Error(`不支援的備份版本（${data.version ?? "未知"}），請使用較新版的 PageAsk。`);
  }
  if (!data.settings || typeof data.settings !== "object") throw new Error("備份檔缺少設定內容。");
  return {
    exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
    settings: applyIpadDefaults(data.settings, data.settings.ipad),
    memories: cleanMemories(data.memories),
    history: cleanHistory(data.history),
  };
}

// 匯入的空 API key 不會覆蓋目前已設定的 key。
export function mergeImportedSettings(current, imported) {
  const merged = { ...imported };
  for (const field of KEY_FIELDS) {
    if (!imported[field] && current?.[field]) merged[field] = current[field];
  }
  return merged;
}

export function backupFilename(date = new Date(), { includeKeys = false } = {}) {
  const stamp = date.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  return `pageask-backup-${stamp}${includeKeys ? "-with-keys" : ""}.json`;
}

// 有 canShare({ files }) 時用分享表單（可存到「檔案」），否則用 <a download>。回傳 "shared" | "downloaded" | "cancelled"。
export async function downloadBackup(backup, filename, { nav = globalThis.navigator, doc = globalThis.document } = {}) {
  const json = JSON.stringify(backup, null, 2);
  if (typeof nav?.share === "function" && typeof nav?.canShare === "function" && typeof File === "function") {
    const file = new File([json], filename, { type: "application/json" });
    if (nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: "PageAsk 備份" });
        return "shared";
      } catch (error) {
        if (error?.name === "AbortError") return "cancelled";
        // 其他錯誤（例如需要使用者手勢）改走下載。
      }
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = doc.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return "downloaded";
}
