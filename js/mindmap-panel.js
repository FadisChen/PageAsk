// 心智圖對話框與生成流程，擴充版與 iPad 版共用。
import { friendlyApiError } from "./gemini.js";
import { generateMindmap, MINDMAP_TOOL_NAME } from "./mindmap.js";
import { pngBlob, renderMindmap, svgBlob } from "./mindmap-view.js";
import { saveFile } from "./save-file.js";
import { loadMindmap, saveMindmap } from "./storage.js";

const TEMPLATE = `
  <header class="dialog-header">
    <div><p class="eyebrow">PAGEASK · MIND MAP</p><h2 id="mindmapTitle">心智圖</h2></div>
    <button class="dialog-close" data-mindmap="close" type="button" aria-label="關閉心智圖">×</button>
  </header>
  <div class="mindmap-status is-hidden" role="status"><span></span>
    <button class="button button-secondary button-small" data-mindmap="cancel" type="button">取消</button>
  </div>
  <div class="mindmap-canvas"></div>
  <p class="mindmap-summary"></p>
  <footer class="mindmap-actions">
    <button class="button button-secondary button-small" data-mindmap="fit" type="button">重設檢視</button>
    <button class="button button-secondary button-small" data-mindmap="enlarge" type="button">放大檢視</button>
    <button class="button button-secondary button-small" data-mindmap="svg" type="button">下載 SVG</button>
    <button class="button button-secondary button-small" data-mindmap="png" type="button">下載 PNG</button>
  </footer>`;

// getText(scope)：回傳要整理的文字；getSettings()：{ apiKey, model }。
// enlarge(button) 由平台決定；share 表示下載時優先用分享表單。
export function createMindmapPanel({ getText, getSettings, onNeedKey, enlarge, share = false }) {
  const dialog = document.createElement("dialog");
  dialog.className = "settings-dialog mindmap-dialog";
  dialog.id = "mindmapDialog";
  dialog.setAttribute("aria-labelledby", "mindmapTitle");
  dialog.innerHTML = TEMPLATE;
  document.body.appendChild(dialog);

  const query = (selector) => dialog.querySelector(selector);
  const title = query("#mindmapTitle");
  const status = query(".mindmap-status");
  const canvas = query(".mindmap-canvas");
  const summary = query(".mindmap-summary");
  let record = null;
  let view = null;
  let job = null;

  function setStatus(message, { busy = false, error = false } = {}) {
    status.classList.toggle("is-hidden", !message);
    status.classList.toggle("is-error", error);
    status.querySelector("span").textContent = message;
    query('[data-mindmap="cancel"]').classList.toggle("is-hidden", !busy);
  }

  function show(next) {
    record = next;
    title.textContent = record?.title || "心智圖";
    summary.textContent = record?.summary || "";
    view = record ? renderMindmap(canvas, record) : null;
    if (!record) canvas.replaceChildren();
    for (const button of dialog.querySelectorAll(".mindmap-actions button")) button.disabled = !record;
  }

  function open() {
    if (!dialog.open) dialog.showModal();
  }

  function cancel() {
    job?.abort();
    job = null;
    setStatus("");
  }

  async function showLast() {
    open();
    if (job) return;
    setStatus("");
    const last = await loadMindmap();
    if (job) return;
    show(last);
    if (!last) setStatus("還沒有產生過心智圖。");
  }

  async function generate(scope, { signal } = {}) {
    const text = getText(scope).trim();
    if (!text) throw new Error(scope === "conversation" ? "目前沒有對話內容可以整理。" : "目前沒有閱讀來源可以整理。");
    const { apiKey, model } = getSettings();
    if (!apiKey) {
      onNeedKey?.();
      throw new Error("請先輸入 Gemini API key。");
    }
    cancel();
    const controller = new AbortController();
    job = controller;
    const abort = () => { if (job === controller) cancel(); };
    signal?.addEventListener("abort", abort, { once: true });
    open();
    setStatus("正在產生心智圖…", { busy: true });
    try {
      const result = await generateMindmap({ apiKey, model, text, signal: controller.signal });
      controller.signal.throwIfAborted();
      const next = await saveMindmap({ ...result, scope, createdAt: Date.now() });
      controller.signal.throwIfAborted();
      show(next);
      setStatus("");
      return next;
    } catch (error) {
      if (!controller.signal.aborted) setStatus(friendlyApiError(error), { error: true });
      throw controller.signal.aborted ? new DOMException("已取消", "AbortError") : error;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (job === controller) job = null;
    }
  }

  async function download(kind) {
    if (!record) return;
    try {
      const blob = kind === "svg" ? svgBlob(record) : await pngBlob(record);
      await saveFile(blob, `pageask-mindmap.${kind}`, { share, title: record.title });
    } catch (error) {
      setStatus(`下載失敗：${error.message}`, { error: true });
    }
  }

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) return dialog.close();
    const button = event.target.closest("button[data-mindmap]");
    const action = button?.dataset.mindmap;
    if (action === "close") dialog.close();
    else if (action === "cancel") cancel();
    else if (action === "fit") view?.fit();
    else if (action === "enlarge") enlarge(button, dialog);
    else if (action === "svg" || action === "png") void download(action);
  });
  show(null);

  // 按鈕觸發時，錯誤已顯示在對話框或由 onNeedKey 處理。
  const start = (scope) => generate(scope).catch((error) => console.warn("PageAsk mind map:", error.message));

  return { generate, start, showLast, dialog };
}

export function createMindmapToolHandlers(panel, { companion = false } = {}) {
  return {
    [MINDMAP_TOOL_NAME]: async ({ call, signal }) => {
      const scope = companion || call.args?.scope === "conversation" ? "conversation" : "source";
      try {
        const { title, summary } = await panel.generate(scope, { signal });
        return { response: { result: "心智圖已顯示在畫面上。", title, summary }, scheduling: "WHEN_IDLE" };
      } catch (error) {
        if (error.name !== "AbortError") throw new Error(friendlyApiError(error));
        return { response: { result: "已取消產生心智圖。" }, scheduling: "SILENT" };
      }
    },
  };
}
