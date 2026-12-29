// 放大檢視分頁：只從 storage 讀取最後一張心智圖。
import { MINDMAP_KEY } from "./js/constants.js";
import { pngBlob, renderMindmap, svgBlob } from "./js/mindmap-view.js";
import { saveFile } from "./js/save-file.js";
import { loadMindmap } from "./js/storage.js";

const byId = (id) => document.getElementById(id);
let record = null;
let view = null;

async function render() {
  record = await loadMindmap();
  byId("pageTitle").textContent = record?.title || "還沒有產生過心智圖";
  byId("summary").textContent = record?.summary || "";
  view = record ? renderMindmap(byId("canvas"), record) : null;
  if (!record) byId("canvas").replaceChildren();
  for (const id of ["fitButton", "svgButton", "pngButton"]) byId(id).disabled = !record;
}

async function download(kind) {
  try {
    await saveFile(kind === "svg" ? svgBlob(record) : await pngBlob(record), `pageask-mindmap.${kind}`);
  } catch (error) {
    byId("summary").textContent = `下載失敗：${error.message}`;
  }
}

byId("fitButton").addEventListener("click", () => view?.fit());
byId("svgButton").addEventListener("click", () => void download("svg"));
byId("pngButton").addEventListener("click", () => void download("png"));
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && MINDMAP_KEY in changes) void render();
});
void render();
