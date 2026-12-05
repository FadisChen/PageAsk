# PageAsk iPad 版規劃（PWA ＋ 捷徑／Userscript）

> 詳細實作規格見 [IMPLEMENTATION.md](IMPLEMENTATION.md)。目標裝置：iPad mini 5。
> 目標：在 iPad mini 上自用、零開發與部署費用。目前只有規劃，尚未實作或實機測試。
> 「免費」只指開發、部署、安裝不用錢；Gemini、Tavily、Google Maps 的 API 用量另計。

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
