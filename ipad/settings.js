import { SETTINGS_KEY } from "../js/constants.js";
import { cleanSettings, loadSettings, saveSettings } from "../js/storage.js";

export const DEFAULT_IPAD_SETTINGS = Object.freeze({ keepAwake: true, removeDuplicateReplies: false });

export function cleanIpadSettings(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    keepAwake: source.keepAwake !== false,
    removeDuplicateReplies: source.removeDuplicateReplies === true,
  };
}

// 擴充版的 cleanSettings 會丟掉未知欄位，所以 ipad 欄位在這裡另外讀寫。
export function applyIpadDefaults(settings, ipad) {
  return { ...cleanSettings(settings), ipad: cleanIpadSettings(ipad) };
}

export async function loadAppSettings(backend) {
  const raw = await backend.get("local", SETTINGS_KEY);
  return applyIpadDefaults(await loadSettings(), raw?.ipad);
}

export async function saveAppSettings(value, backend) {
  const next = applyIpadDefaults(value, value?.ipad);
  const saved = await saveSettings(next);
  const result = { ...saved, ipad: next.ipad };
  await backend.set("local", SETTINGS_KEY, result);
  return result;
}
