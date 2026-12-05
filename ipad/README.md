# PageAsk iPad 版（PWA）規劃

> 目標：在 iPad mini 上自用、零費用。本資料夾目前只有規劃，尚未實作。

## 1. 開發方式選擇

| 方案 | 費用 | 需要 Mac | 有效期限 | 結論 |
| --- | --- | --- | --- | --- |
| **PWA（網頁 App，加入主畫面）** | 免費 | 否 | 永久 | ✅ 採用 |
| Safari Web Extension | 自簽免費但 7 天過期；上架需 US$99/年 | 是（Xcode） | 7 天 | ❌ |
| 原生 App / Capacitor 包殼 | 同上 | 是 | 7 天 | ❌ |

採用 PWA 的理由：

- iPadOS Safari 支援 PWA 必要的 API：WebSocket、`getUserMedia`（麥克風、鏡頭）、AudioWorklet、WebGL、IndexedDB、Service Worker、Geolocation。
- Gemini Live、Tavily、Places 都由瀏覽器端直接呼叫，**不需要後端**，用靜態網站託管就夠了。
- 現有 `js/` 模組幾乎不依賴 Chrome：只有 `js/storage.js` 和 `sidepanel.js` 用到 `chrome.*`，可以直接共用。
- 託管：本 repo 是公開 repo，用 **GitHub Pages**（免費），由 GitHub Actions 自動部署。網站本身不含任何金鑰，API key 只存在 iPad 本機。

## 2. 功能取捨

### 移除（iPad 上做不到）

| 功能 | 原因 |
| --- | --- |
| 瀏覽器工具（分頁、歷史紀錄、書籤、Reading List、下載） | PWA 無法存取 Safari 的瀏覽器資料 |
| 讀取目前網頁、選取網頁區塊、右鍵反白選單 | 沒有 extension 的注入權限，也沒有 content script |
| 分享畫面（分頁、視窗、螢幕） | iPadOS Safari 不支援 `getDisplayMedia` |
| `chrome.permissions` 選用權限流程、`chrome://settings` 連結 | 改用系統權限提示＋說明文字 |

### 調整（用替代做法）

| 原功能 | iPad 版做法 |
| --- | --- |
| Side panel 工作區 | 全螢幕 PWA；可搭配 Safari 使用 Split View／Slide Over 並排 |
| 讀取目前網頁 | ① 貼上網址 → 輔助模型以 Gemini `url_context` 工具抓取並整理成來源<br>② 貼上文字（剪貼簿）<br>③（選用）iOS 捷徑：在 Safari 分享選單「取得網頁內容」→ 複製 → 開啟 PageAsk 後自動貼上 |
| 本機檔案來源 | 保留：`<input type="file">` 可從「檔案」App 或 iCloud Drive 選取 PDF、TXT、MD、CSV、JSON |
| 鏡頭 | 保留，並新增前、後鏡頭切換（`facingMode`） |
| `chrome.storage.local` | 改用 IndexedDB，並呼叫 `navigator.storage.persist()` |
| `chrome.storage.session` | 改用 `sessionStorage` 或只放在記憶體 |
| `chrome.runtime.getURL` | 改成相對路徑（`./avatars/...`、`./vendor/...`） |
| 資料備份 | 新增「匯出／匯入 JSON」（設定、記憶、歷史），避免 Safari 清除網站資料後遺失 |
| Avatar | 預設改用 Luna 2D（較省電、省記憶體）；VRM 保留但限制 `devicePixelRatio ≤ 2`、降低幀率 |
| 螢幕休眠 | 對談中使用 Screen Wake Lock API；不支援時提示使用者關閉自動鎖定 |

### iPad 平台限制（需要接受）

- **背景執行**：切到其他 App 或鎖定螢幕後，麥克風與 WebSocket 會暫停。回到前景時用既有的 session resumption 重連，並在 UI 顯示「已暫停」。
- **音訊需要使用者手勢**：`AudioContext` 必須在點擊「開始」的事件中建立或 `resume()`。另外要處理 iOS 的 `interrupted` 狀態（例如來電、Siri）。
- **取樣率**：iOS 常強制使用 48 kHz。`audio.js` 已經會 resample 到 16 kHz，需要在實機上確認播放端的 24 kHz 音訊也正常。
- **CORS（待驗證）**：Tavily、Places API (New) 的 REST 端點能否從瀏覽器直接呼叫，必須在 Phase 0 測試。若被擋，iPad 版先停用該工具（不加後端，維持免費）。
- **API key 安全**：key 以明文存在該網域的 IndexedDB。只適合個人裝置，建議在 Google Cloud 為 key 設定 HTTP referrer 限制（綁定 Pages 網域）。
- **儲存清除**：加入主畫面的 PWA 不適用 Safari 的 7 天清除規則，但仍可能因空間不足被清除，所以需要匯出備份。

## 3. 架構

```text
PageAsk/
├── js/                     # 共用核心（Gemini、音訊、Avatar、記憶、歷史…）
├── js/storage.js           # 改為可替換 backend（chrome / idb）
├── ipad/
│   ├── README.md           # 本文件
│   ├── index.html          # PWA 主畫面（取代 sidepanel.html）
│   ├── app.js              # 由 sidepanel.js 移除 chrome 相依後改寫
│   ├── platform/
│   │   ├── storage-idb.js  # IndexedDB backend
│   │   ├── source-url.js   # 網址 → url_context → 來源
│   │   └── lifecycle.js    # visibilitychange、Wake Lock、音訊中斷處理
│   ├── styles.ipad.css     # 觸控尺寸、safe-area、橫直向、鍵盤 visualViewport
│   ├── manifest.webmanifest
│   ├── sw.js               # 離線 app shell 快取（不快取 API）
│   ├── icons/              # 180/192/512 圖示
│   └── vite.config.js      # root=ipad，outDir=ipad/dist，複製 avatars、vendor
└── .github/workflows/ipad-pages.yml  # build → GitHub Pages
```

共用原則：

- `js/` 內的模組不得新增 `chrome.*` 呼叫。平台差異一律放在 `ipad/platform/` 或擴充版的 `background.js`。
- `js/storage.js` 重構為 `createStorage(backend)`，擴充版傳入 chrome backend，iPad 版傳入 IndexedDB backend。既有測試必須維持通過。
- 工具宣告依平台組合：iPad 版只提供 `search_web`、`find_place`、`analyze_youtube_video`、`set_avatar_emotion`、`play_avatar_gesture`。

## 4. 實作階段

| 階段 | 內容 | 完成條件 |
| --- | --- | --- |
| Phase 0 驗證 | 用最小頁面在 iPad mini 實測：Gemini Live 語音往返、AudioWorklet、48 kHz、CORS（Tavily、Places）、WebGL 效能 | 列出可用／不可用清單，更新本文件 |
| Phase 1 骨架 | `ipad/` 的 Vite 設定、manifest、sw、GitHub Pages 部署；storage 抽象化 | iPad 可「加入主畫面」並開啟空殼 |
| Phase 2 核心對談 | 陪伴模式：語音、文字、字幕、Luna Avatar、設定、API key 測試 | 在 iPad 上完成 10 分鐘語音對談 |
| Phase 3 來源 | 檔案來源、貼上文字、網址 → `url_context` | 三種來源都能問答 |
| Phase 4 延伸 | 記憶、歷史紀錄、匯出／匯入、鏡頭（前後切換）、Tavily、地圖、YouTube | 功能與擴充版對齊（扣除移除項） |
| Phase 5 打磨 | 觸控 UI、橫直向、鍵盤遮擋、Wake Lock、前景恢復重連、VRM 效能 | 實機日常使用一週無阻塞問題 |

## 5. 待決事項

- [ ] Tavily、Places 的 CORS 實測結果
- [ ] VRM 在 iPad mini 上的幀率與發熱，決定是否只保留 Luna
- [ ] 是否要做 iOS 捷徑（分享選單 → PageAsk）
- [ ] 部署網域：`<user>.github.io/PageAsk/` 或自訂網域
