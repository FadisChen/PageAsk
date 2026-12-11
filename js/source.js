import {
  MAX_SOURCE_CHARS,
  MAX_SOURCE_FULL_CHARS,
  MAX_SOURCE_TOKENS,
  SOURCE_TOKEN_WARNING_TOKENS,
} from "./constants.js";
import { estimateTokens, isCjkCharacter } from "./storage.js";
import { cleanSourceMetadata } from "./page-metadata.js";

const SOURCE_KINDS = new Set(["web-selection", "web-block", "web-page", "file"]);

export function normalizeSourceText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v ]+\n/g, "\n")
    .replace(/\n[\t\f\v ]+/g, "\n")
    .replace(/[\t\f\v ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// 結構化網頁文字（extractPageContent 的輸出）保留行首縮排，讓巢狀清單與程式碼維持層級。
export function normalizeStructuredText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function createActiveSource(input, limit = MAX_SOURCE_CHARS, tokenLimit = MAX_SOURCE_TOKENS) {
  if (!input || !SOURCE_KINDS.has(input.kind)) {
    throw new Error("不支援的來源類型。");
  }
  const normalized = input.structured ? normalizeStructuredText(input.text) : normalizeSourceText(input.text);
  if (!normalized) throw new Error("來源中沒有可供對談的文字。");

  const characters = Array.from(normalized);
  const originalChars = characters.length;
  const originalTokens = estimateSourceTokens(normalized);
  const retained = retainWithinLimits(characters, limit, tokenLimit);
  const url = safePageUrl(input.url);
  const metadata = cleanSourceMetadata(input.metadata);
  const truncated = retained.chars < originalChars;

  return {
    kind: input.kind,
    title: cleanLabel(input.title) || defaultTitle(input.kind),
    ...(url ? { url } : {}),
    ...(input.mimeType ? { mimeType: String(input.mimeType).slice(0, 120) } : {}),
    text: retained.text,
    originalChars,
    retainedChars: retained.chars,
    originalTokens,
    retainedTokens: retained.tokens,
    tokenWarning: retained.tokens >= SOURCE_TOKEN_WARNING_TOKENS,
    truncated,
    ...(metadata ? { metadata } : {}),
    // 超出 Live 上限的部分仍保留，供來源閱讀工具按需讀取。
    ...(truncated ? { fullText: characters.slice(0, MAX_SOURCE_FULL_CHARS).join("") } : {}),
    ...(originalChars > MAX_SOURCE_FULL_CHARS ? { fullTextTruncated: true } : {}),
  };
}

export const estimateSourceTokens = estimateTokens;

function retainWithinLimits(characters, maxChars, maxTokens) {
  let cjk = 0;
  let other = 0;
  let end = 0;
  for (const character of characters) {
    if (end >= maxChars) break;
    const isCjk = isCjkCharacter(character);
    const nextCjk = cjk + Number(isCjk);
    const nextOther = other + Number(!isCjk);
    if (nextCjk + Math.ceil(nextOther / 4) > maxTokens) break;
    cjk = nextCjk;
    other = nextOther;
    end += 1;
  }

  return {
    text: characters.slice(0, end).join(""),
    chars: end,
    tokens: cjk + Math.ceil(other / 4),
  };
}

export function safePageUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function cleanLabel(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
}

function defaultTitle(kind) {
  if (kind === "web-selection") return "網頁反白文字";
  if (kind === "web-block") return "網頁內容區塊";
  if (kind === "web-page") return "網頁全文";
  return "上傳檔案";
}
