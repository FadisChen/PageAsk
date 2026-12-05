import { API_BASE, AUXILIARY_MODEL } from "../js/constants.js";
import { describeCorsError } from "./cors.js";

export const URL_SOURCE_PROMPT = "請讀取這個網址，輸出網頁的標題（第一行）與完整正文（保留原文語言，不要摘要、不要評論，移除導覽列、廣告、頁尾）。";
export const URL_SOURCE_UNREADABLE = "無法讀取這個網頁（可能需要登入或禁止擷取）。";

export function buildUrlSourceRequest(url) {
  return {
    contents: [{ role: "user", parts: [{ text: `${URL_SOURCE_PROMPT}\n\n${url}` }] }],
    tools: [{ url_context: {} }],
  };
}

// 純函式：把 generateContent 回應轉成 { title, text }。第一行是標題（去掉 Markdown 標題符號），其餘是正文。
export function parseUrlSourceResponse(data) {
  const candidate = data?.candidates?.[0];
  const retrieval = urlRetrievalStatuses(candidate);
  if (retrieval.length && !retrieval.some((status) => /SUCCESS/i.test(status))) {
    throw new Error(URL_SOURCE_UNREADABLE);
  }
  const answer = (candidate?.content?.parts || [])
    .filter((part) => typeof part?.text === "string" && part.thought !== true)
    .map((part) => part.text)
    .join("")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!answer) throw new Error(URL_SOURCE_UNREADABLE);

  const lines = answer.split("\n");
  const title = cleanTitle(lines.shift());
  const text = lines.join("\n").trim();
  if (!text) throw new Error(URL_SOURCE_UNREADABLE);
  return { title, text };
}

function urlRetrievalStatuses(candidate) {
  const metadata = candidate?.urlContextMetadata || candidate?.url_context_metadata;
  const entries = metadata?.urlMetadata || metadata?.url_metadata || [];
  return entries
    .map((entry) => entry?.urlRetrievalStatus ?? entry?.url_retrieval_status)
    .filter((status) => typeof status === "string");
}

function cleanTitle(line) {
  return String(line ?? "")
    .replace(/^\s{0,3}#{1,6}\s*/, "")
    .replace(/\s+#+\s*$/, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .trim();
}

export async function fetchUrlSource(url, {
  apiKey,
  model = AUXILIARY_MODEL,
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  if (!apiKey) throw new Error("請先到設定輸入 Gemini API key。");
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal,
      body: JSON.stringify(buildUrlSourceRequest(url)),
    });
  } catch (error) {
    // Gemini 本身有開放 CORS，所以沒有 HTTP 回應多半是網路問題。
    if (describeCorsError(error)) throw new Error("無法連線到 Google，請檢查網路連線。");
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}：${data?.error?.message || response.statusText || "請求失敗"}（${model}）`);
  }
  if (data?.promptFeedback?.blockReason) throw new Error(URL_SOURCE_UNREADABLE);
  const { title, text } = parseUrlSourceResponse(data);
  return { kind: "web-page", title, url, text };
}
