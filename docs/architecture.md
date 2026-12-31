# 架構

## 建置基準

- Chrome Manifest V3 擴充版與 iPad PWA，原生 HTML／CSS／JavaScript（ES module），Vite `^7.1.5`。
- 測試 `node --test`，Node.js 20.19+ 或 22.12+。
- 心智圖不新增任何 npm 依賴或 vendor 檔案。

## 分層

| 位置 | 責任 | 限制 |
|---|---|---|
| `js/` | 共用核心 | 不呼叫 `chrome.*`（平台差異在 `js/platform/`） |
| `sidepanel.*`、`background.js`、`content-picker.js`、`mindmap.*` | 擴充版介面 | |
| `ipad/` | iPad 介面 | 不 import 擴充版的檔案 |

既有模組的說明見 `README.md` 與 `ipad/IMPLEMENTATION.md`。

## 對談

`buildSystemInstruction({ persona, memories, source, date, webSearch })` 依序組合人格、固定規則、來源規則、目前時間、記憶與來源內容。來源規則一律附上，因為來源可能中途才加入；沒有來源時不附來源內容。

- 開場的來源在系統指示內；中途的變更由 `LiveSession.updateSource` 以 `clientContent` 送出，重連後重送最新一份。
- `state.sessionSources` 記錄本場用過的來源。是否整理記憶、歷史紀錄與 iPad 草稿的 `mode` 都由它推導（非空為 `reading`，否則為 `companion`）。

## 心智圖

| 檔案 | 責任 |
|---|---|
| `js/mindmap-layout.js` | 節點驗證、換行、樹狀版面。不可 import 其他模組（`background.js` 經 `storage.js` 載入它） |
| `js/mindmap.js` | prompt、schema、Gemini 呼叫、回應解析、語音工具宣告。不碰 DOM 與 storage |
| `js/mindmap-panel.js` | 兩版共用的對話框、生成流程（單一工作、取消）與工具 handler |
| `js/save-file.js` | 下載或分享檔案（iPad 備份也用它） |
| `js/mindmap-view.js` | 把版面畫成 SVG、縮放平移、匯出 SVG／PNG |
| `js/storage.js` | 讀寫最後一張心智圖 |
| `mindmap.html`／`mindmap.js` | 擴充版的放大檢視分頁 |

### 主要介面

```js
// js/mindmap-layout.js
validateNodes(nodes)                                   // → 乾淨的節點陣列；不合法時拋錯
layoutMindmap(nodes, measure)                          // → { boxes, edges, width, height }

// js/mindmap.js
generateMindmap({ apiKey, model, text, signal, fetchImpl }) // → { title, summary, nodes }
buildMindmapDeclaration()                              // Live 工具宣告
buildMindmapRules()                                    // 附加的系統指示

// js/storage.js
loadMindmap() / saveMindmap(record)
```

`record` 為 `{ title, summary, nodes: [{ id, parentId, label }], scope, createdAt }`，`scope` 為 `source` 或 `conversation`。

### 資料流

```
按鈕 ──────────────┐
語音 create_mind_map ┤→ 取內容（state.source 或 state.transcript.preview()）
                     → generateMindmap → validateNodes → saveMindmap → 對話框畫圖
                                                       └→ 語音時只回傳 title 與 summary 給 Live
```

- 內容在執行當下才讀取。逐字稿只能用 `preview()`；`snapshot()` 會清空緩衝，造成歷史紀錄重複。
- 同時只有一個生成工作。新工作中止舊的；失敗或取消時舊圖不變。
- 放大分頁不接收訊息，只從 storage 讀取最後一張，並在它變更時重畫。

### Gemini API

`POST {API_BASE}/models/{輔助模型}:generateContent`，帶 `responseMimeType: "application/json"` 與 `responseSchema`，與記憶整理相同的作法。內容放在 `<context>` 內並聲明不可信。

## 儲存

| 位置 | 鍵 | 內容 |
|---|---|---|
| local | `pageAskMindMap` | 最後一張心智圖（不含原文） |

擴充版用 `chrome.storage.local`，iPad 版用 IndexedDB。iPad 備份檔不含心智圖。

## 錯誤處理

| 情況 | 處理 |
|---|---|
| 未填 API key | 開啟設定，不送出請求 |
| 沒有來源或逐字稿 | 按鈕隱藏或停用；語音工具回傳原因 |
| HTTP 錯誤 | 經 `friendlyApiError` 顯示在對話框內 |
| 回應不是合法 JSON 或節點不合法 | 顯示格式錯誤，可重試 |
| 使用者取消、對談結束中止工具 | 不顯示錯誤，保留舊圖 |

所有模型產生的文字都以 `textContent` 放進 DOM／SVG。

## 測試方式

- `tests/mindmap.test.mjs`：節點驗證、回應解析、版面不重疊、工具宣告、storage 清理。
- `npm test`、`npm run build`、`npm run build:ipad`。
- 瀏覽器實測兩個介面，`generateContent` 以假資料攔截；項目見 `features.md`。
