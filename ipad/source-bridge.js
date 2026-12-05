// 解析剪貼簿內容：捷徑／Userscript 複製的 pageask-source JSON、單一網址或一般文字。
export const SOURCE_PAYLOAD_TYPE = "pageask-source";
export const SOURCE_PAYLOAD_VERSION = 1;
export const BRIDGE_SOURCE_KINDS = Object.freeze(["web-page", "web-selection", "web-block"]);
export const PASTED_TEXT_TITLE = "貼上的文字";

export function parseClipboardSource(text) {
  const raw = typeof text === "string" ? text : "";
  const trimmed = raw.trim();
  if (!trimmed) return { type: "empty" };

  const payload = parsePayload(trimmed);
  if (payload) return { type: "source", input: payload };

  const url = singleHttpUrl(trimmed);
  if (url) return { type: "url", url };

  return {
    type: "text",
    input: { kind: "web-selection", title: PASTED_TEXT_TITLE, text: raw },
  };
}

// 只在內容像 JSON 物件時才嘗試解析；格式不符（版本、kind、沒有文字）一律當作一般文字處理。
function parsePayload(trimmed) {
  if (!trimmed.startsWith("{")) return null;
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  if (data.type !== SOURCE_PAYLOAD_TYPE || data.version !== SOURCE_PAYLOAD_VERSION) return null;
  const source = data.source;
  if (!source || typeof source !== "object" || !BRIDGE_SOURCE_KINDS.includes(source.kind)) return null;
  if (typeof source.text !== "string") return null;
  return {
    kind: source.kind,
    title: typeof source.title === "string" ? source.title : "",
    url: typeof source.url === "string" ? source.url : "",
    text: source.text,
  };
}

function singleHttpUrl(trimmed) {
  if (/\s/.test(trimmed)) return "";
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}
