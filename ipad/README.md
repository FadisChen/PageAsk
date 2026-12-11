# PageAsk iPad 版規劃（PWA ＋ 捷徑／Userscript）

> 詳細實作規格見 [IMPLEMENTATION.md](IMPLEMENTATION.md)。目標裝置：iPad mini 5。
> 目標：在 iPad mini 上自用、零開發與部署費用。程式已全部實作並通過自動測試與 Playwright（iPad 模擬）驗證，**尚未在實機測試**，請依 §0 的清單驗收。
> 「免費」只指開發、部署、安裝不用錢；Gemini、Tavily、Google Maps 的 API 用量另計。

## 0. 實作狀態、建置與安裝

### 實作狀態

| 階段 | 內容 | 狀態 |
| --- | --- | --- |
| A 基礎 | 儲存抽象化（IndexedDB／memory backend）、`ipad/` 的 Vite、manifest、Service Worker、圖示、Pages workflow、build 測試 | 完成 |
| B 主程式 | `ipad/app.js`（Luna、對談、記憶、歷史）、`lifecycle.js`（Wake Lock、前後景、草稿）、audio 調整、版面、截圖上傳、前後鏡頭、CORS 錯誤說明 | 完成 |
| C 來源與備份 | 貼上閱讀來源（`source-bridge.js`）、網址來源（`url-source.js`）、捷徑（`shortcuts/`）、Userscript（`userscript/`）、備份匯出／匯入（`backup.js`） | 完成 |
| 實機驗證 | Phase 0 與下方清單 | **待辦** |
| Phase 4 延伸 | App 內收藏、待讀清單、Tavily／Places 轉發 Worker | 暫不實作（見 IMPLEMENTATION.md §16） |

### 本機建置與預覽

```bash
npm ci
npm test                 # 含 tests/ipad-*.test.mjs
npm run build:ipad       # 輸出到 ipad/dist（含 sw.js、Luna 與 pdf.js，不含 sha.vrm）
npx vite preview --config ipad/vite.config.js   # 或：python3 -m http.server -d ipad/dist 4173
```

Service Worker 與剪貼簿 API 需要 `https` 或 `localhost`。擴充版的 `npm run build` 不受影響。

### 部署

- GitHub Pages 的 Source 已設為「GitHub Actions」。**合併到 `main` 後**由 `.github/workflows/ipad-pages.yml` 自動測試、建置並部署。
- 網址：https://fadischen.github.io/PageAsk/
- 更新後，PWA 偵測到新的 Service Worker 且不在對談中，會顯示「已更新，重新載入」提示列。
- 建議到 Google Cloud 為 Gemini API key 設定 HTTP referrer 限制（綁定上述網域）。

### 安裝到 iPad

1. 用 **Safari** 開啟上面的網址。
2. 點「分享」→「加入主畫面」→ 加入。之後從主畫面圖示開啟（standalone）。
3. 開啟「設定」（⚙）→ 輸入 Gemini API key →「測試並儲存」。
4. 選配：建立[「傳給 PageAsk」捷徑](shortcuts/README.md)，或安裝 [Userscript](userscript/README.md)，用來把網頁內容複製到剪貼簿，再在 PageAsk 按「加入來源 → 貼上閱讀來源」。

### 來源與備份入口

- **貼上閱讀來源**：讀取剪貼簿（捷徑／Userscript 的 JSON、單一網址或純文字），先顯示預覽再套用；剪貼簿讀取失敗時改為手動貼上。
- **輸入網址**：用輔助模型的 `url_context` 讀取公開網頁（可取消）。
- **備份**：設定 → 備份，匯出（不含／含 API key）與匯入（對談中無法匯入；備份中沒有 key 時保留現有 key）。

### 實機測試清單（iPad mini 5）

安裝與外觀
- [ ] 加入主畫面後以 standalone 模式開啟，狀態列與 safe-area 正常，離線時仍能開啟 App 外殼
- [ ] 直向、橫向與 Split View（窄寬度）版面正常，沒有水平捲軸，觸控目標好按
- [ ] 螢幕鍵盤出現時（visualViewport）輸入列被抬到鍵盤上方；設定、網址、貼上等 `<dialog>` 在鍵盤開啟時仍置中可操作
- [ ] 長時間使用的發熱與 Luna 的流暢度

音訊與對談
- [ ] 在「開始對談」點擊中建立並 resume `AudioContext`，有聲音輸出（48 kHz 收音與重取樣）
- [ ] Gemini Live 語音往返、插話、字幕、純文字模式
- [ ] 來電或 Siri 之後 `AudioContext` 進入 `interrupted`，回到 App 能恢復（必要時點一下畫面）
- [ ] 切到背景再回來，麥克風 track 已 `ended` 時能重新取得
- [ ] 背景超過 8 秒再回到前景，自動以 resumption handle 重連並顯示「重新連線中」
- [ ] Wake Lock 有效（對談中螢幕不鎖定）；不支援時設定頁有提示
- [ ] 異常結束後重開，顯示逐字稿草稿復原提示列（保存／捨棄）

視覺輸入
- [ ] 前、後鏡頭切換（rear camera）可用
- [ ] `getDisplayMedia` 是否存在（沒有時「分享畫面」按鈕應隱藏）
- [ ] 上傳截圖（`OffscreenCanvas.convertToBlob` 或退回的縮圖流程）能縮圖並讓 Luna 回應

外部服務
- [ ] Tavily 搜尋、Google Places 是否被 CORS 擋下（被擋時應顯示 CORS 說明）
- [ ] 輸入網址（`url_context`）能讀取公開網頁；讀不到時顯示明確錯誤

來源與備份
- [ ] 「貼上閱讀來源」：iPadOS 跳出「貼上」確認，點允許後出現預覽；拒絕時退回手動貼上對話框
- [ ] 捷徑流程：Safari → 分享 →「傳給 PageAsk」（整頁與反白文字兩種），第一次允許網站存取，貼上後內容正確
- [ ] Userscript 流程：浮動按鈕可拖曳；整頁、反白文字、選取區塊（擴大／縮小／確認／取消）；剪貼簿寫入成功並顯示 toast
- [ ] 備份：匯出走分享表單可「儲存到檔案」（或 `<a download>`）；在另一份資料（或清除網站資料後）匯入還原

## 1. 方案

| 角色 | 技術 | 負責 |
| --- | --- | --- |
| 主程式 | **PWA**（Safari「加入主畫面」），GitHub Pages 託管 | Gemini Live 對談、Luna、字幕、記憶、歷史紀錄、檔案來源、鏡頭 |
| 網頁來源（第一版） | **iOS 捷徑**（Safari 分享選單 →「在網頁上執行 JavaScript」） | 擷取整頁正文或反白文字 → 剪貼簿 |
| 網頁來源（進階，選配） | **Userscript**（App Store 免費的 Userscripts 擴充功能） | 浮動按鈕、觸控選取網頁區塊 → 剪貼簿 |
| 備援來源 | 在 PWA 內貼上網址 → 輔助模型用 Gemini `url_context` 抓取 | 不需登入的公開網頁 |

捷徑和 Userscript 都把來源複製到剪貼簿，PWA 只要提供一個「貼上閱讀來源」按鈕就能接收，兩者不需要互相溝通。

不採用：

- Safari Web Extension、原生 App、Capacitor：沒有付費開發者帳號，每 7 天就要用 Mac 重新簽署。
- Orion 瀏覽器：WebExtension 支援仍屬實驗性，PageAsk 的核心是長時間語音與 Avatar，風險過高。
- 獨立 repo：維持同一個 repo，`js/` 核心共用，`ipad/` 作為另一個 build target。

## 2. 功能對照

### 保留（沿用 `js/` 共用模組）

- Gemini Live 語音、VAD、插話、字幕、純文字模式、session resumption
- **Luna 真人 2D Avatar**：表情、嘴型、眨眼、`play_avatar_gesture`（Luna 會以點頭和前傾呈現）
- 陪伴模式、人格設定、長期記憶與會後整理
- 歷史紀錄：搜尋、釘選、匯出 Markdown
- 檔案來源：PDF、TXT、MD、CSV、JSON，從「檔案」App 選取
- 來源閱讀工具：`get_source_outline`、`search_source`、`read_source_section`（閱讀模式；長來源超過 Live 上限時按需讀取後段）
- YouTube 分析（輔助模型，走 Gemini REST）
- 鏡頭：新增前、後鏡頭切換；proactive video 只在有即時影像時才能開啟

### 移除

| 功能 | 原因 |
| --- | --- |
| **VRM 3D Avatar** | 只需要 Luna。iPad 版的 bundle 不包含 three.js、`@pixiv/three-vrm` 和 `sha.vrm`（約 3.2 MB），設定頁也拿掉「真人模式」切換 |
| 瀏覽器工具：分頁、歷史紀錄、書籤、Reading List、下載 | PWA 無法存取 Safari 的資料 |
| Chrome side panel、右鍵選單、`chrome.permissions` 流程 | Chrome 專屬功能 |

### 調整

| 原功能 | iPad 版做法 |
| --- | --- |
| 讀取目前網頁、反白文字 | 用捷徑擷取 → 剪貼簿 → 在 PWA 按「貼上閱讀來源」 |
| 網頁區塊選取 | 用 Userscript：點一下選取元素，再用「擴大／縮小」按鈕沿著 DOM 父子節點調整範圍，最後確認 |
| 分享畫面 | 偵測 `getDisplayMedia`，支援時才顯示按鈕；另外新增「上傳截圖」作為穩定的替代方案 |
| Tavily、Google Maps | 先實測 CORS。如果被擋，用 Cloudflare Workers 免費額度做簡單轉發（key 由前端帶入，Worker 不保存）；Maps 預設關閉 |
| 儲存 | 設定、記憶、歷史紀錄改存 IndexedDB（歷史紀錄上限 8 MiB，不適合 localStorage）；目前來源只放在記憶體；靜態資產用 Service Worker 快取 |
| 備份 | 新增 JSON 匯出、匯入（設定、記憶、歷史紀錄） |
| 版面 | 全螢幕工作區，可以和 Safari 分割畫面並排；處理觸控、safe-area、螢幕小鍵盤遮擋 |

### 新增（選配，Phase 4）

把原本的瀏覽器工具改成 PageAsk 自己管理的 App 內工具：

| 原工具 | iPad 版 |
| --- | --- |
| `search_history` | `search_reading_log`：搜尋讀過的來源 |
| `search_bookmarks`、`add_bookmark` | PageAsk 收藏 |
| `add_to_reading_list` | PageAsk 待讀清單 |
| `navigate_tab` | 在字幕區顯示可點擊的連結 |

## 3. 平台限制（必須接受）

- **只能在前景使用**：切換 App、鎖定螢幕或系統回收記憶體時，麥克風和 WebSocket 會中斷。處理方式：
  - 監聽 `visibilitychange` 和 `pagehide`，定期存檔逐字稿
  - 回到前景時用 session resumption 重連
  - 對談中使用 Screen Wake Lock，避免螢幕自動鎖定
- **音訊**：`AudioContext` 必須在點擊事件中建立或 `resume()`，也要處理來電或 Siri 造成的 `interrupted` 狀態。iOS 常使用 48 kHz，`audio.js` 已經會 resample，需實機確認。
- **剪貼簿**：PWA 讀取剪貼簿時 iPadOS 會跳出「貼上」確認，這是正常行為。
- **API key**：以明文存在 IndexedDB，只適合個人裝置。建議在 Google Cloud 為 key 設定 HTTP referrer 限制，綁定 Pages 網域。
- **Gemini 免費層**：額度與資料使用條款以 Google 公告為準。

## 4. 架構

```text
PageAsk/
├── js/                         # 共用核心（不得新增 chrome.* 呼叫）
│   ├── storage.js              # 改為 createStorage(backend)
│   └── platform/
│       ├── chrome.js           # chrome.storage backend、getURL（擴充版用）
│       ├── web.js              # IndexedDB backend、相對路徑（iPad 版用）
│       └── capabilities.js     # getDisplayMedia、wakeLock、clipboard 等功能偵測
├── sidepanel.* / background.js # 擴充版，維持不變
└── ipad/
    ├── README.md               # 本文件
    ├── index.html
    ├── app.js                  # 由 sidepanel.js 精簡：只用 Luna、去掉 chrome 與瀏覽器工具
    ├── lifecycle.js            # 前景／背景切換、Wake Lock、音訊中斷、逐字稿存檔
    ├── source-bridge.js        # 解析剪貼簿 JSON、網址 → url_context
    ├── styles.ipad.css
    ├── manifest.webmanifest
    ├── sw.js                   # 只快取 app shell 和 Luna 資產，不碰 API
    ├── icons/
    ├── vite.config.js          # root=ipad，outDir=ipad/dist
    ├── shortcuts/              # 捷徑的 JavaScript 和安裝說明
    └── userscript/pageask.user.js
```

- 新增 `npm run build:ipad`、`.github/workflows/ipad-pages.yml`，部署到 `https://fadischen.github.io/PageAsk/`。
- 擴充版的 `npm run build`、`npm test` 行為不變。

### 剪貼簿來源格式

`kind` 直接對應現有來源類型（`web-page`、`web-selection`、`web-block`），PWA 會沿用 `js/source.js` 的上限與清理邏輯。

```json
{
  "type": "pageask-source",
  "version": 1,
  "source": { "kind": "web-page", "title": "…", "url": "https://…", "text": "…" }
}
```

## 5. 實作階段

| 階段 | 內容 | 完成條件 |
| --- | --- | --- |
| 0 驗證 | 用最小測試頁在 iPad mini 實測：Live 語音往返、AudioWorklet、48 kHz、Luna 的 WebGL 效能、Tavily／Places CORS、`getDisplayMedia` | 更新本文件的可用清單 |
| 1 骨架 | `js/platform/`、storage 抽象化、`ipad/` 的 Vite、manifest、sw、Pages 部署 | 可以加入主畫面；擴充版測試全部通過 |
| 2 陪伴 | 語音、文字、字幕、Luna、設定、記憶、歷史紀錄、匯出／匯入、lifecycle 處理 | 前景連續對談 10 分鐘；切換 App 回來能自動重連 |
| 3 閱讀 | 捷徑、貼上來源、網址 → `url_context`、檔案來源 | 三種網頁來源都能問答 |
| 4 延伸 | 鏡頭前後切換、上傳截圖、分享畫面偵測、Tavily、Maps、YouTube、App 內收藏與待讀清單、Userscript 區塊選取 | 依需求逐項完成 |

## 6. 待確認

- [ ] iPad mini 的世代與 iPadOS 版本（影響 `getDisplayMedia`、Wake Lock 支援）
- [ ] Tavily、Places 的 CORS 實測結果
- [ ] 是否需要 Phase 4 的 App 內收藏與待讀清單
