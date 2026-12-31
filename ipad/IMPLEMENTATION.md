# PageAsk iPad 版：實作規格

> 本文件是 `ipad/README.md` 的詳細版，給實作者照著做。目標裝置：**iPad mini 5**（A12、3 GB RAM、7.9 吋），執行它支援的最新 iPadOS 與 Safari。
> 開發期間沒有實機，所有 iPad 專屬行為都必須用**功能偵測**判斷，不得依賴 user agent 或版本號。

## 0. 通則

- UI 文字一律使用臺灣繁體中文，語氣與擴充版一致。
- `js/` 是共用核心：**不得新增 `chrome.*` 呼叫**，也不得 import three.js。平台差異放在 `js/platform/` 或 `ipad/`。
- 擴充版行為不能改變：`npm test`、`npm run build` 必須維持通過，`dist/` 產物維持不變。
- 不新增任何 npm 依賴（Vite 已足夠）。不使用 CDN 或遠端 script。
- 能抽成純函式的邏輯就放進可測試的模組，並在 `tests/` 新增 `ipad-*.test.mjs`。
- 只使用既有的模型 ID（`gemini-4-live`、`gemini-flash-lite-latest`），`tests/static.test.mjs` 會檢查。

## 1. 目標裝置的限制

| 項目 | 規格 | 實作要求 |
| --- | --- | --- |
| 畫面 | 768×1024 pt（直向），1024×768（橫向）；Split View 時寬度可能只有 320 | 版面在寬 320–1024 都可用；使用 `100dvh`、`env(safe-area-inset-*)` |
| 輸入 | 觸控為主，螢幕鍵盤會遮住下半部 | 觸控目標 ≥ 44×44 px；不依賴 hover；用 `visualViewport` 把輸入列移到鍵盤上方 |
| 記憶體 | 3 GB | 只載入 Luna；不載入 three.js、VRM |
| 音訊 | 硬體多半是 48 kHz；`AudioContext` 需要使用者手勢；可能進入 `interrupted` 狀態 | 見 §6 |
| 背景 | 切換 App 或鎖定螢幕後，JS、麥克風、WebSocket 會被暫停或關閉 | 見 §6 |
| `getDisplayMedia` | 可能不支援 | 偵測到才顯示「分享畫面」按鈕 |
| Wake Lock | 可能不支援 | 偵測到才使用，否則在設定頁提示關閉自動鎖定 |
| 剪貼簿 | `navigator.clipboard.readText()` 必須在點擊事件中呼叫，系統會跳出「貼上」確認 | 讀取失敗時退回到可以手動貼上的 textarea |

## 2. 檔案結構

```text
js/
  storage.js                  # 改為透過 backend 存取（見 §3）
  platform/
    storage-backends.js       # createChromeBackend()、createIndexedDbBackend()、createMemoryBackend()
    capabilities.js           # detectCapabilities()：displayMedia、wakeLock、clipboardRead、share、standalone
  screen-share.js             # createCameraSource 增加 facingMode 參數（預設 "user"，擴充版行為不變）
ipad/
  README.md / IMPLEMENTATION.md
  index.html
  app.js                      # 主程式（由 sidepanel.js 精簡而來）
  lifecycle.js                # 前景／背景切換、Wake Lock、音訊恢復、逐字稿草稿
  source-bridge.js            # 剪貼簿 JSON、網址、純文字 → 來源
  url-source.js               # 網址 → Gemini url_context → 正文
  backup.js                   # 匯出／匯入 JSON
  image-frame.js              # 截圖縮圖並轉成 JPEG bytes
  styles.ipad.css
  public/
    manifest.webmanifest
    icons/                    # apple-touch-icon-180.png、icon-192.png、icon-512.png、icon-maskable-512.png
  sw.js                       # 由 build 腳本產生 precache 清單後輸出
  vite.config.js
  scripts/
    copy-static.mjs           # 複製 Luna、pdf.js、產生 sw.js
    make-icons.mjs            # 用 Playwright 由 Luna 臉部圖產生圖示（一次性，產物要 commit）
  shortcuts/
    README.md                 # 手動建立捷徑的步驟
    extract.js                # 捷徑「在網頁上執行 JavaScript」的程式碼
  userscript/
    pageask.user.js
.github/workflows/ipad-pages.yml
tests/ipad-*.test.mjs
```

`package.json` 新增：

```json
"build:ipad": "vite build --config ipad/vite.config.js && node ipad/scripts/copy-static.mjs",
"check:ipad": "vite build --config ipad/vite.config.js"
```

## 3. 儲存抽象化

`js/storage.js` 對外 API（`loadSettings`、`saveSettings`、`loadSource`、`saveSource`、`clearSource`、`loadMemories`、`saveMemories`、`loadHistory`、`saveHistory`）**名稱與回傳值不變**，內部改成：

```js
let backend = null;
export function setStorageBackend(value) { backend = value; }
function getBackend() {
  if (!backend) backend = createChromeBackend(); // 擴充版不需要改任何呼叫端
  return backend;
}
```

backend 介面：

```js
{
  get(area, key) -> Promise<any>        // area: "local" | "session"
  set(area, key, value) -> Promise<void>
  remove(area, key) -> Promise<void>
  onChange?(listener) -> unsubscribe    // listener({ area, key, newValue })
}
```

- `createChromeBackend()`：包裝 `chrome.storage.local`／`chrome.storage.session`。
- `createIndexedDbBackend({ dbName = "pageask", indexedDB = globalThis.indexedDB })`：一個 object store `kv`，key 為 `${area}:${key}`。`session` 一律存在記憶體 `Map`，不寫入 IndexedDB。開啟時呼叫 `navigator.storage?.persist?.()`（失敗則忽略）。
- `createMemoryBackend()`：供測試與 IndexedDB 不可用時退回。
- `sidepanel.js` 裡的 `chrome.storage.onChanged` 保持原樣（擴充版專用）。

## 4. iPad 版設定

沿用 `cleanSettings`，iPad 版在載入後強制套用：

- 不顯示、不提供瀏覽器工具相關設定與按鈕。

保留的設定：Gemini API key（測試並儲存）、Tavily key、Google Maps key、使用目前位置、顯示逐字稿、看畫面時主動回應、聲線、輔助模型、人格、長期記憶開關與預算。

另外新增 iPad 專用設定，存在同一個 settings 物件的 `ipad` 欄位，由 `ipad/app.js` 自行清理：

- `ipad.keepAwake`（預設 `true`）：對談中使用 Wake Lock。

### 重複回覆移除（`js/duplicate-reply.js`，與擴充版共用）

`GuardedLiveSession` 繼承共用的 `LiveSession`，在訊息進入前比對輸出逐字稿。

- 比對前去掉標點與空白、統一成繁體。第二段要從頭一字不差地重複，且講到第一段的八成，才算重複（實際發生時兩次的語音與字幕相同）。多講一個回合至少 4 字，同一回合內至少 12 字。換句話說的重複不處理。
- 分兩種：多講一個回合（期間沒有使用者輸入，且在上一段播完後 1.5 秒內開口）、同一回合內講兩遍（三遍以上視為刻意，整段保留）。工具回覆不影響判定，只寫進紀錄。
- 打字送出、被打斷或重新連線時清空比對狀態。
- 一律啟用，沒有開關。疑似重複的語音與字幕先暫扣：內容分歧，或 `generationComplete` 時仍不夠像重複，就立即放行，到 `turnComplete` 仍相符才丟棄。有語音但超過 1.5 秒沒有逐字稿時放行。
- 第一次回覆已排入播放的語音不受影響。伺服器端的對話脈絡仍留有重複內容，用量照算。
- iPad 版的紀錄在「逐字稿」視窗的「重複回覆紀錄」，只存在記憶體，下次開始對談時清空。console 的 `repeatedReply` 不含對話內容。紀錄會註明第二次的語音資料是否也完全相同，只供判讀，不影響判定。

## 5. `ipad/app.js`

以 `sidepanel.js` 為起點複製並精簡。不要讓 `sidepanel.js` import iPad 的程式。如果某段邏輯在兩邊完全相同，而且抽出來不會改變擴充版行為，可以抽到 `js/` 共用；否則先複製。

### 移除

- 擴充版已不含 VRM；只保留 Luna。
- 所有 `chrome.*` 呼叫：`runtime.onMessage`、`runtime.sendMessage`、`permissions.*`、`tabs.*`、`storage.onChanged`。
- 瀏覽器工具：`js/browser-tools.js` 的宣告、確認卡片、啟用按鈕。
- 「整頁內容」、「選取網頁區塊」按鈕和右鍵選單相關流程。
- 開啟 `chrome://settings/...` 的按鈕，改成文字說明：「請到 iPad『設定 → Safari → 相機／麥克風』或在網址列的『大小』選單允許。」

### 替換

| 原本 | iPad 版 |
| --- | --- |
| `chrome.runtime.getURL("vendor/pdf.worker.min.js")` | `new URL("./vendor/pdf.worker.min.js", document.baseURI).href` |
| `chrome.runtime.getURL("avatars/luna/")` | `new URL("./avatars/luna/", document.baseURI).href` |
| `setStorageBackend` 未設定 | 啟動時 `setStorageBackend(await createIndexedDbBackend())`，失敗則用 memory backend，並顯示「無法保存資料」警告 |

### 來源區塊的按鈕

沒有來源時只顯示「加入來源」下拉選單；已有來源時改為「更換來源」（同一個選單）與「移除來源」兩顆按鈕。選單項目：

1. **貼上閱讀來源**：見 §7。
2. **輸入網址**：開啟對話框，輸入網址後呼叫 `url-source.js`。
3. **選擇檔案**：沿用現有的 `<input type="file">`（`accept` 包含 `.pdf,.txt,.md,.csv,.json` 及對應 MIME）。

### 視覺輸入（對談中才可使用，一次只能用一種）

- **鏡頭**：沿用 `createCameraSource`，增加「切換前後鏡頭」按鈕（停止目前串流後，用另一個 `facingMode` 重新取得）。
- **分享畫面**：只在 `capabilities.displayMedia` 為 true 時顯示。
- **上傳截圖**：`<input type="file" accept="image/*">`，經 `image-frame.js` 把長邊縮到 1024、JPEG 品質 0.8，再依序呼叫 `session.sendVideoFrame(bytes)` 和 `session.sendText("（使用者上傳了一張截圖，請依照畫面內容回應。）")`。未連線時按鈕停用。
- 「看畫面時主動回應」只有鏡頭或分享畫面這類即時影像才生效，截圖不觸發。

### 工具

LiveSession 已經支援 `additionalToolDeclarations` 和 `toolHandlers`，iPad 版只提供：

- `search_web`：有 Tavily key 才提供（既有邏輯）
- `find_place`：有 Maps key 才提供（沿用 `js/places.js`）
- `analyze_youtube_video`、`set_avatar_emotion`、`play_avatar_gesture`：既有
- `create_mind_map`：一律提供（見下節）

### 心智圖

與擴充版共用 `js/mindmap*.js`，規格見 `docs/features.md`。差異：「放大檢視」是全螢幕對話框而非新分頁；下載優先用分享表單（`js/save-file.js`）。最後一張心智圖存在 IndexedDB 的 `local:pageAskMindMap`，備份檔不包含。

**CORS 錯誤處理**：`fetch` 拋出 `TypeError`（無 HTTP 回應）時，tool 回傳錯誤 `"此服務無法從瀏覽器直接連線（可能是 CORS 限制）。"`；設定頁的「測試並儲存」遇到相同錯誤時，也要顯示這段說明，而不是一般的 key 錯誤。這段判斷寫成純函式並加上測試。

### Tool feed、網路搜尋來源、YouTube 結果、地點卡片

照擴充版顯示，連結使用 `target="_blank" rel="noopener"`。

## 6. 生命週期：`ipad/lifecycle.js`

匯出 `createLifecycle({ onHidden, onVisible, getWakeLockWanted })`，負責：

1. **Wake Lock**：對談開始時 `navigator.wakeLock.request("screen")`，`visible` 時若仍在對談就重新申請，對談結束時釋放。不支援時靜默略過。
2. **`visibilitychange` → hidden**、**`pagehide`**：
   - 呼叫 `onHidden()`，由 app 把目前逐字稿寫入 IndexedDB 的 `local:pageAskTranscriptDraft`（含 `mode`（用過來源為 `reading`，否則為 `companion`）、`source.title`、`startedAt`、`lines`）。
   - 對談進行中每 30 秒也寫一次草稿。
3. **`visibilitychange` → visible**：
   - `audioContext.resume()`（若狀態為 `suspended` 或 `interrupted`）。
   - 若 LiveSession 已停止重試或 socket 已關閉，就用既有的 resumption handle 重新連線；畫面狀態顯示「重新連線中」。
   - 麥克風 track 若已 `ended`，重新取得麥克風。
4. **啟動時**：若存在草稿（表示上次沒有正常結束），顯示提示列：「上次的對談沒有正常結束，要存進歷史紀錄嗎？」，提供「保存」與「捨棄」。正常結束對談時刪除草稿。

`js/audio.js` 的調整（擴充版行為不變）：

- `AudioContext` 必須在點擊「開始」的同步呼叫鏈中建立；如果目前在 `await` 之後才建立，改成先建立再 await 其他工作。
- 監聽 `context.onstatechange`，提供 `resume()` 方法。
- 播放 24 kHz PCM 時以 `AudioBuffer` 的 sampleRate 指定 24000，讓瀏覽器自行重取樣（確認目前做法，必要時調整）。

## 7. 網頁來源：`ipad/source-bridge.js`

`parseClipboardSource(text)` 是純函式，回傳以下其中之一：

- `{ type: "source", input }`：JSON 且 `type === "pageask-source"`、`version === 1`、`source.kind` 是 `web-page`／`web-selection`／`web-block` 之一。`input` 交給 `createActiveSource`。
- `{ type: "url", url }`：整段文字只有一個 http(s) 網址。
- `{ type: "text", input }`：其他非空文字，`kind: "web-selection"`、`title: "貼上的文字"`。
- `{ type: "empty" }`。

「貼上閱讀來源」按鈕流程：

1. 在 click handler 中呼叫 `navigator.clipboard.readText()`。
2. 失敗或不支援時，開啟對話框，讓使用者在 textarea 手動貼上後按「確定」。
3. 依解析結果建立來源，`url` 類型交給 `url-source.js`。
4. 套用前先顯示來源預覽（標題、網址、字數、token 估計），沿用擴充版的預覽 UI。

### `ipad/url-source.js`

`fetchUrlSource(url, { apiKey, model, fetchImpl, signal })`：

- POST `${API_BASE}/models/${model}:generateContent?key=...`，帶 `tools: [{ url_context: {} }]`。
- Prompt：「請讀取這個網址，輸出網頁的標題（第一行）與完整正文（保留原文語言，不要摘要、不要評論，移除導覽列、廣告、頁尾）。」
- 回傳 `{ kind: "web-page", title, url, text }`；回應中沒有文字時，丟出「無法讀取這個網頁（可能需要登入或禁止擷取）。」
- 回應解析寫成純函式並加上測試。

## 8. 捷徑：`ipad/shortcuts/`

`.shortcut` 檔需要簽署，無法用程式產生，所以提供程式碼加上手動建立步驟。

`extract.js`（貼進捷徑的「在網頁上執行 JavaScript」動作）：

- 有反白文字時：`kind: "web-selection"`，文字取 `window.getSelection().toString()`。
- 沒有反白時：`kind: "web-page"`，正文依序取 `article`、`main`、`[role=main]`、`body` 的 `innerText`；先移除 `nav, header, footer, aside, script, style, noscript, form`（在 clone 上處理，不改動原頁面）。
- 文字上限 200,000 字元（PWA 端仍會再套用 `createActiveSource` 的上限）。
- 最後呼叫 `completion(JSON.stringify({ type: "pageask-source", version: 1, source: {...} }))`。

`README.md` 步驟：

1. 捷徑 App → 新增捷徑 → 名稱「傳給 PageAsk」。
2. 捷徑詳細資訊 → 開啟「顯示在分享表單」，輸入類型只勾「Safari 網頁」。
3. 加入動作「在網頁上執行 JavaScript」，貼上 `extract.js`。
4. 加入動作「拷貝到剪貼簿」。
5. 加入動作「顯示通知」：「已複製，請切換到 PageAsk 按『貼上閱讀來源』」。
6. 使用：在 Safari 中點分享按鈕 → 「傳給 PageAsk」。第一次執行時需要允許捷徑存取該網站。

`extract.js` 的擷取邏輯要能在 Node 中用最小的假 DOM 測試；如果不容易，至少測試 JSON 組裝與截斷的函式。

## 9. Userscript：`ipad/userscript/pageask.user.js`

目標：App Store 的「Userscripts」擴充功能。

- Metadata：`@name PageAsk 來源擷取`、`@match *://*/*`、`@run-at document-idle`、`@noframes`、`@grant none`。
- 在右下角顯示一個可拖曳的圓形按鈕（避開 safe-area），點擊後展開選單：「整頁」、「反白文字」、「選取區塊」。
- **選取區塊**（觸控）：
  - 點擊頁面元素時，`preventDefault` 該次點擊並加上外框高亮。
  - 浮動工具列提供：「擴大」（改選 `parentElement`，並把原本的元素推進堆疊）、「縮小」（從堆疊取回）、「確認」、「取消」。
  - 確認後取該元素的 `innerText`。
- 複製：在點擊事件中呼叫 `navigator.clipboard.writeText(json)`；失敗時改用隱藏 textarea 加 `document.execCommand("copy")`。成功後顯示 toast：「已複製，請切換到 PageAsk 貼上」。
- 所有 UI 放在 Shadow DOM 中，`z-index` 最大值，不得汙染頁面樣式。
- 與 `extract.js` 共用同一份 JSON 格式（`kind` 為 `web-page`／`web-selection`／`web-block`）。

## 10. 備份：`ipad/backup.js`

- `createBackup({ settings, memories, history }, { includeKeys })`：輸出 `{ type: "pageask-backup", version: 1, exportedAt, settings, memories, history }`；`includeKeys` 為 false 時清空三組 API key。
- `parseBackup(text)`：驗證格式後，用既有的 `cleanSettings`、`cleanMemories`、`cleanHistory` 清理；匯入時不會用空 key 覆蓋現有 key。
- 下載：有 `navigator.canShare({ files })` 時用 `navigator.share` 分享檔案，否則用 `<a download>`。
- 設定頁新增「備份」區塊：「匯出（不含 API key）」、「匯出（含 API key）」（需要確認）、「匯入」。

## 11. PWA

### `manifest.webmanifest`

```json
{
  "name": "PageAsk",
  "short_name": "PageAsk",
  "lang": "zh-Hant-TW",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "orientation": "any",
  "background_color": "#…（取自 styles）",
  "theme_color": "#…",
  "icons": [192, 512, maskable 512]
}
```

`index.html` 需包含：`<link rel="manifest">`、`<link rel="apple-touch-icon" href="icons/apple-touch-icon-180.png">`、`<meta name="apple-mobile-web-app-capable" content="yes">`、`<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`、`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`、`<meta name="theme-color">`。

### 圖示

用 `ipad/scripts/make-icons.mjs` 搭配 Playwright（環境已預裝 Chromium，`require('playwright')` 可直接使用），以 `avatars/luna/neutral_closed.webp` 的臉部裁切加上純色背景，輸出各尺寸 PNG。產物要 commit，build 時不重新產生。

### Service Worker：`sw.js`

- Build 腳本列出 `ipad/dist` 中所有檔案，寫入 `PRECACHE` 陣列；cache 名稱帶入內容雜湊。
- `install`：precache 後 `skipWaiting()`；`activate`：刪除舊 cache 後 `clients.claim()`。
- `fetch`：只處理同源的 GET，cache-first；其餘請求（googleapis、tavily、wss）完全不攔截。
- App 偵測到新的 SW 接管時（`controllerchange`），且目前不在對談中，顯示「已更新，重新載入」提示列。

### Vite：`ipad/vite.config.js`

- `root: ipad`，`base: "./"`，`build.outDir: ipad/dist`，`emptyOutDir: true`。
- `publicDir: ipad/public`。
- 保留 `assetsInlineLimit` 對 `audio-capture-worklet.js` 的處理（與根目錄設定一致）。
- 若 Vite 對 root 以外的 `../js` import 有限制，設定 `server.fs.allow: [repoRoot]`。

### `ipad/scripts/copy-static.mjs`

- 複製 `avatars/luna/`（不含 `SOURCE.md` 以外的非圖片檔可以略過），以及 `vendor/pdf.min.js`、`vendor/pdf.worker.min.js` 到 `ipad/dist/`。
- 產生 `ipad/dist/sw.js`。

## 12. 版面：`ipad/styles.ipad.css`

- 以 `styles.css` 為基礎（在 `index.html` 同時載入，再用 `styles.ipad.css` 覆寫），或者複製後精簡；選擇對擴充版零影響的做法。
- 版面配置：
  - 寬度 ≥ 900：左側 Luna 與字幕，右側來源、輸入列與工具區。
  - 寬度 < 900：單欄，Luna 在上、控制列在下。
- 主要控制列（開始／結束、麥克風靜音、文字輸入、視覺輸入）固定在底部，加上 `padding-bottom: env(safe-area-inset-bottom)`。
- 鍵盤：監聽 `visualViewport.resize`，用 CSS 變數 `--keyboard-offset` 把輸入列往上推。
- 停用雙擊縮放：`touch-action: manipulation`。
- 按鈕和連結的觸控目標至少 44×44 px。
- `prefers-reduced-motion` 時，Luna 沿用既有的 reducedMotion 處理。

## 13. 部署：`.github/workflows/ipad-pages.yml`

```yaml
on:
  push:
    branches: [main]
    paths: ["ipad/**", "js/**", "avatars/luna/**", "vendor/**", "package*.json", ".github/workflows/ipad-pages.yml"]
  workflow_dispatch:
permissions: { contents: read, pages: write, id-token: write }
concurrency: { group: pages, cancel-in-progress: true }
jobs:
  build:   # Node 22、npm ci、npm test、npm run build:ipad、actions/upload-pages-artifact（path: ipad/dist）
  deploy:  # actions/deploy-pages，environment: github-pages
```

使用者需要手動完成一次：GitHub repo → Settings → Pages → Source 選「GitHub Actions」。

## 14. 測試與驗收（無實機）

### 自動測試（`npm test`）

- `tests/ipad-storage.test.mjs`：memory backend；`setStorageBackend` 後 `saveSettings`／`loadSettings` 往返；session area 不寫入持久層。
- `tests/ipad-source-bridge.test.mjs`：JSON、網址、純文字、空白、錯誤版本、未知 kind。
- `tests/ipad-url-source.test.mjs`：回應解析、沒有文字時的錯誤、request body 含 `url_context`。
- `tests/ipad-backup.test.mjs`：不含 key 的匯出、匯入不覆蓋 key、格式錯誤。
- `tests/ipad-build.test.mjs`：執行 `npm run build:ipad` 後檢查：
  - `ipad/dist/index.html` 存在，manifest 可解析且欄位正確。
  - 所有 JS bundle 都不含 `three`／`VRMLoaderPlugin`／`chrome.`。
  - 沒有 `sha.vrm`；有 `avatars/luna/neutral_closed.webp`。
  - `sw.js` 的 precache 清單涵蓋 index.html 與所有 bundle。
- 既有測試全部維持通過。

### 手動驗證（Playwright＋Chromium，iPad 模擬）

用 `devices["iPad Mini"]`（直向）與自訂 1024×768（橫向）、320×1024（Split View）：

- 開啟 `vite preview` 的頁面，沒有 console error。
- 設定對話框可以開關；不輸入 key 時顯示提示。
- Luna 有畫出來（canvas 非空白）。
- 模擬 `navigator.clipboard.readText` 回傳 JSON，按「貼上閱讀來源」後出現預覽。
- 三種寬度都沒有水平捲軸，底部控制列可見。
- 各寬度存成截圖（scale 1），供審閱。

### 需要實機才能驗證（列入 `ipad/README.md` 的測試清單）

- 加入主畫面後以 standalone 模式開啟
- Gemini Live 語音往返、插話、48 kHz 收音
- 切換 App 後回來能自動重連、Wake Lock 有效
- Tavily／Places CORS
- 捷徑與 Userscript 的剪貼簿流程
- 前後鏡頭切換、`getDisplayMedia` 是否存在
- 長時間使用的發熱與 Luna 的流暢度

## 15. 實作順序

1. **A：基礎**（§3、§11、§13、§14 的 build 測試）：儲存抽象化、`ipad/` 的 Vite、copy、sw、manifest、圖示、workflow。
2. **B：主程式**（§4、§5、§6、§12）：`app.js`、`lifecycle.js`、audio 調整、版面、截圖、鏡頭切換、CORS 錯誤處理。
3. **C：來源與備份**（§7–§10）：`source-bridge`、`url-source`、捷徑、Userscript、備份。
4. 最後：Playwright 手動驗證，更新 `ipad/README.md`（狀態、安裝步驟、實機測試清單）。

每個步驟完成後執行 `npm test && npm run build && npm run build:ipad`，並用 Conventional Commits 格式的中文訊息 commit。

## 16. 暫不實作

- App 內收藏、待讀清單、閱讀紀錄工具（等實機使用後再決定）
- Tavily／Places 的 Cloudflare Worker 轉發（等 CORS 實測結果）
- Orion、Safari Web Extension
