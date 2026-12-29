import {
  CONVERSATION_MODES,
  DEFAULT_SETTINGS,
  getLiveModelOption,
  HISTORY_KEY,
  LEGACY_COMPANION_SYSTEM_PROMPT,
  MAX_COMPANION_PROMPT_CHARS,
  MAX_HISTORY_ENTRY_CHARS,
  MAX_MEMORY_BUDGET_TOKENS,
  MAX_MEMORY_CHARS,
  MEMORIES_KEY,
  MINDMAP_KEY,
  SETTINGS_KEY,
  SOURCE_KEY,
  VOICES,
} from "./constants.js";
import { validateNodes } from "./mindmap-layout.js";
import { createChromeBackend } from "./platform/storage-backends.js";

let backend = null;

export function setStorageBackend(value) {
  backend = value;
}

function getBackend() {
  if (!backend) backend = createChromeBackend();
  return backend;
}

export async function loadSettings() {
  return cleanSettings(await getBackend().get("local", SETTINGS_KEY));
}

export async function saveSettings(value) {
  const settings = cleanSettings(value);
  await getBackend().set("local", SETTINGS_KEY, settings);
  return settings;
}

export function cleanSettings(value) {
  const settings = value && typeof value === "object" ? value : {};
  return {
    apiKey: typeof settings.apiKey === "string" ? settings.apiKey.trim() : DEFAULT_SETTINGS.apiKey,
    tavilyApiKey: typeof settings.tavilyApiKey === "string" ? settings.tavilyApiKey.trim() : DEFAULT_SETTINGS.tavilyApiKey,
    mapsApiKey: typeof settings.mapsApiKey === "string" ? settings.mapsApiKey.trim() : DEFAULT_SETTINGS.mapsApiKey,
    mapsUseLocation: settings.mapsUseLocation === true,
    showCaption: settings.showCaption !== false,
    proactiveVideo: settings.proactiveVideo === true,
    textOnly: settings.textOnly === true,
    liveModel: getLiveModelOption(settings.liveModel).id,
    voiceName: VOICES.includes(settings.voiceName) ? settings.voiceName : DEFAULT_SETTINGS.voiceName,
    auxiliaryModel: cleanModelId(settings.auxiliaryModel, DEFAULT_SETTINGS.auxiliaryModel),
    conversationMode: CONVERSATION_MODES.includes(settings.conversationMode)
      ? settings.conversationMode
      : DEFAULT_SETTINGS.conversationMode,
    companionSystemPrompt: settings.companionSystemPrompt === LEGACY_COMPANION_SYSTEM_PROMPT
      ? DEFAULT_SETTINGS.companionSystemPrompt
      : cleanString(
        settings.companionSystemPrompt,
        DEFAULT_SETTINGS.companionSystemPrompt,
        MAX_COMPANION_PROMPT_CHARS,
      ),
    companionMemoryEnabled: settings.companionMemoryEnabled !== false,
    companionMemoryBudgetTokens: numberInRange(
      settings.companionMemoryBudgetTokens,
      200,
      MAX_MEMORY_BUDGET_TOKENS,
      DEFAULT_SETTINGS.companionMemoryBudgetTokens,
    ),
  };
}

// Accepts a bare model id or a "models/"-prefixed one; anything that is not a plain id falls back.
export function cleanModelId(value, fallback = "") {
  const id = typeof value === "string" ? value.trim().replace(/^models\//, "") : "";
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(id) ? id : fallback;
}

export async function loadSource() {
  return (await getBackend().get("session", SOURCE_KEY)) || null;
}

export async function saveSource(source) {
  await getBackend().set("session", SOURCE_KEY, source);
  return source;
}

export async function clearSource() {
  await getBackend().remove("session", SOURCE_KEY);
}

export async function loadMemories() {
  return cleanMemories(await getBackend().get("local", MEMORIES_KEY));
}

export async function saveMemories(value) {
  const memories = cleanMemories(value);
  await getBackend().set("local", MEMORIES_KEY, memories);
  return memories;
}

export function cleanMemories(value) {
  return Array.isArray(value) ? value.map(cleanMemory).filter(Boolean) : [];
}

export function cleanMemory(value) {
  if (!value || typeof value !== "object") return null;
  const content = typeof value.content === "string" ? value.content.trim().slice(0, MAX_MEMORY_CHARS) : "";
  if (!content) return null;
  const now = Date.now();
  const createdAt = Number(value.createdAt) || now;
  const updatedAt = Number(value.updatedAt) || createdAt;
  return {
    id: typeof value.id === "string" && value.id ? value.id : makeId(),
    content,
    locked: Boolean(value.locked),
    userConfirmed: typeof value.userConfirmed === "boolean" ? value.userConfirmed : Boolean(value.locked),
    lastConfirmedAt: Number(value.lastConfirmedAt) || updatedAt,
    createdAt,
    updatedAt,
  };
}

export function createMemory(content, locked = true, {
  userConfirmed = true,
  lastConfirmedAt = Date.now(),
} = {}) {
  const now = Date.now();
  return cleanMemory({
    id: makeId(),
    content,
    locked,
    userConfirmed,
    lastConfirmedAt,
    createdAt: now,
    updatedAt: now,
  });
}

export function updateMemory(current, content, locked = current?.locked, {
  userConfirmed = true,
  lastConfirmedAt = Date.now(),
} = {}) {
  if (!current) return null;
  return cleanMemory({
    ...current,
    content,
    locked,
    userConfirmed,
    lastConfirmedAt,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: Date.now(),
  });
}

export async function loadMindmap() {
  return cleanMindmap(await getBackend().get("local", MINDMAP_KEY));
}

export async function saveMindmap(value) {
  const record = cleanMindmap(value);
  if (record) await getBackend().set("local", MINDMAP_KEY, record);
  return record;
}

export function cleanMindmap(value) {
  if (!value || typeof value !== "object") return null;
  let nodes;
  try { nodes = validateNodes(value.nodes); }
  catch { return null; }
  return {
    title: cleanString(value.title, "未命名", 240),
    summary: typeof value.summary === "string" ? value.summary.trim() : "",
    nodes,
    scope: value.scope === "conversation" ? "conversation" : "source",
    createdAt: Number(value.createdAt) || Date.now(),
  };
}

export async function loadHistory() {
  return cleanHistory(await getBackend().get("local", HISTORY_KEY));
}

export async function saveHistory(value) {
  const history = cleanHistory(value);
  await getBackend().set("local", HISTORY_KEY, history);
  return history;
}

export function cleanHistory(value) {
  return Array.isArray(value) ? value.map(cleanHistoryEntry).filter(Boolean) : [];
}

export function cleanHistoryEntry(value) {
  if (!value || typeof value !== "object") return null;
  const rawTranscript = Array.isArray(value.transcript)
    ? value.transcript.map(cleanTranscriptLine).filter(Boolean)
    : [];
  if (!rawTranscript.length) return null;
  const originalChars = rawTranscript.reduce((sum, line) => sum + line.text.length, 0);
  const { transcript, truncated } = capTranscript(rawTranscript, MAX_HISTORY_ENTRY_CHARS);
  const now = Date.now();
  return {
    id: typeof value.id === "string" && value.id ? value.id : makeId(),
    mode: value.mode === "companion" ? "companion" : "reading",
    sourceTitles: Array.isArray(value.sourceTitles)
      ? value.sourceTitles.map((title) => cleanString(title, "", 240)).filter(Boolean)
      : [],
    transcript,
    startedAt: Number(value.startedAt) || now,
    endedAt: Number(value.endedAt) || now,
    pinned: Boolean(value.pinned),
    truncated: Boolean(value.truncated) || truncated,
    originalChars,
    createdAt: Number(value.createdAt) || now,
    updatedAt: Number(value.updatedAt) || Number(value.createdAt) || now,
  };
}

function cleanTranscriptLine(value) {
  if (!value || typeof value !== "object") return null;
  const text = typeof value.text === "string" ? value.text.trim() : "";
  if (!text) return null;
  return { role: value.role === "model" ? "model" : "user", text };
}

function capTranscript(lines, limit) {
  let used = 0;
  const kept = [];
  let truncated = false;
  for (const line of lines) {
    if (used + line.text.length > limit) {
      truncated = true;
      break;
    }
    kept.push(line);
    used += line.text.length;
  }
  if (!kept.length && lines.length) {
    kept.push({ role: lines[0].role, text: lines[0].text.slice(0, limit) });
    truncated = lines[0].text.length > limit;
  }
  return { transcript: kept, truncated: truncated || kept.length < lines.length };
}

export function estimateStorageBytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function isCjkCharacter(character) {
  const code = character.codePointAt(0);
  return (code >= 0x3000 && code <= 0x30ff) || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef);
}

export function estimateTokens(text) {
  let cjk = 0;
  let other = 0;
  for (const character of String(text || "")) {
    if (isCjkCharacter(character)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.ceil(other / 4);
}

export function cleanString(value, fallback, maxLength) {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLength) || fallback;
}

export function numberInRange(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}

export function makeId() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}
