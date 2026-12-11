# PageAsk

PageAsk 是以 Chrome Manifest V3 Side Panel 為主要工作區的 Gemini Live 擴充功能。它可以把目前網頁、使用者選取的內容或本機檔案轉成參考來源，進行可插話的即時語音／文字對談；也可以在陪伴模式中使用本機長期記憶。

本專案已在 PageAsk 內整合 VRM Avatar 與可選的 Luna 真人 2D Avatar，不需要另外安裝或發布 PageAskVRM。Side panel 是完整工作區，字幕直接疊在 Avatar 下緣，不會壓縮模型顯示區。

## 主要功能

- 閱讀模式：使用整頁內容、網頁區塊、右鍵反白文字或本機檔案作為對談來源
- 結構化網頁擷取：整頁與區塊來源保留標題層級、巢狀清單、表格、引用與程式碼區塊；排除隱藏元素、表單控制項，以及整頁模式下的導覽、側欄、頁尾、cookie／分享列；會讀取 open Shadow DOM
- 頁面資訊：一併擷取網站名稱、作者、發布／更新時間、摘要，以及 JSON-LD 結構化資料（文章、商品價格、食譜、活動、FAQ 等），放在來源開頭並顯示於來源卡片
- 長來源按需閱讀：來源超過 Live 上限時，前段放入上下文、其餘保留在本機（最多 60 萬字）；模型可用 `get_source_outline`、`search_source`、`read_source_section` 讀取未載入的章節
- 本機來源支援 PDF、TXT、Markdown、CSV 與 JSON；檔案先在瀏覽器內抽取文字（TXT/CSV 自動辨識 UTF-8 或 Big5；沒有文字層的掃描 PDF 會提示不支援）
- 陪伴模式：不需要來源即可開始對談
- Gemini 4 Live 雙向語音、文字輸入、雙方字幕、VAD、插話、session resumption 與重連
- Side panel 內可切換 VRM 或 Luna 真人 2D Avatar；兩者都支援表情、待機動作與 lip-sync，VRM 另支援骨骼手勢
- Tavily 網路搜尋、Google 地圖查詢（皆選填 BYOK）與非同步 YouTube 影片分析
- 陪伴人格可編輯；長期記憶可新增、編輯、刪除、鎖定與會後整理
- 對談歷史紀錄：搜尋、展開逐字稿、釘選、刪除與匯出 Markdown
- 純文字模式：不申請麥克風也能使用 Live 文字輸入與字幕
- 分享畫面／鏡頭：對談中分享分頁、視窗、螢幕，或開鏡頭（一次一種）；最多每秒一張 JPEG，畫面沒變化時只每 10 秒送一張
- 看畫面時主動回應（設定頁開關，預設關閉，下次開始對談生效）：使用 Gemini 4 Live 的 proactive video，畫面有明顯變化時模型可能主動開口；會增加 API 用量。此模型的 proactive audio 恆開，可能略過與對話無關的聲音
- Side panel 內顯示 tool feed、網路搜尋來源、YouTube 結果與瀏覽器工具結果
- 瀏覽器工具：分頁、歷史紀錄、書籤、Reading List、下載狀態，以及目前網頁的表單查看與填寫
- 會改變瀏覽器狀態的操作一律先顯示確認卡片

## 使用介面與 session 行為

Side panel 統一管理語音、字幕、Avatar、來源、設定、歷史紀錄與工具確認。

- Avatar 預設使用 VRM；可在「設定 → 真人模式」切換至 Luna 真人模式。沒有進行中的對談時，儲存設定後會立即切換。
- 「設定 → 顯示逐字稿」預設開啟；關閉後不在 Avatar 上顯示字幕，仍可由「逐字稿 ↗」查看完整內容。

- 語音模式使用麥克風與 VAD；啟用「純文字模式」時不會建立麥克風擷取，只使用 Live 文字輸入與字幕。
- Live session 使用 context window compression（25,000 tokens 觸發、sliding window 目標 8,000 tokens）、session resumption 與 GoAway/斷線重連。
- 純文字回應若停在明顯未完成的句子，client 會自動要求最多兩次續接；語音模式則維持一般 turn 完成流程。
- 表情與動作工具只控制角色，不列入工具 feed 或口語回覆；網路搜尋、YouTube 與瀏覽器工具結果才會顯示在工具區。
- 結束對談時會保存逐字稿歷史；陪伴模式若啟用記憶，會再以輔助模型（預設 `gemini-3.5-flash-lite`，可在設定中修改）整理未鎖定記憶。

## 系統架構

```mermaid
flowchart LR
  User["使用者"] --> Side["Side panel - Workspace Mode"]
  Side --> Live["Gemini Live API"]
  Live --> Avatar["VRM / 真人 Avatar state and audio"]
  Side --> Worker["Service worker"]
  Worker --> Chrome["Chrome browser APIs"]
```

主要責任邊界如下：

- `sidepanel.js`：主產品介面、Live session、音訊、記憶、工具 feed 與確認 UI
- `background.js`：執行 Chrome API、開啟 side panel、處理 runtime message
- `js/gemini.js`：Gemini Live WebSocket、非同步 function calling、Tavily 網路搜尋、YouTube 與工具回應排程
- `js/places.js`：`find_place` 工具宣告、Google Places API (New) 文字搜尋與 key 驗證
- `js/audio.js`：麥克風 AudioWorklet、PCM 音訊輸入、音訊播放與輸出分析器
- `js/screen-share.js`：螢幕與鏡頭擷取、畫面變化判斷、縮圖與 JPEG 影格
- `js/file-parser.js`：PDF.js 與文字檔解析
- `js/page-extract.js`：注入網頁執行的結構化擷取器（自給自足函式，供 `chrome.scripting` 序列化）
- `js/page-metadata.js`：meta 標籤與 JSON-LD 的整理與格式化
- `js/source-reader.js`：來源切段、大綱、段落讀取與關鍵字搜尋工具
- `js/history.js` / `js/memory.js`：歷史紀錄與陪伴記憶的清理、上限、匯出與整理
- `js/avatar/`：Three.js／VRM、Luna 真人模式的合成與網格動作、表情、手勢、狀態機與 lip-sync
- `js/browser-tools.js`：瀏覽器工具宣告、權限清單、安全 URL 驗證與 mutation 分類
- `js/form-tools.js`：表單工具宣告、參數驗證、確認卡片文字，以及注入網頁的欄位擷取與填寫函式

Live client 不直接呼叫 Chrome API。瀏覽器操作集中在 service worker，網頁區塊選取由 content picker 處理，side panel 負責顯示結果與要求確認。

## Gemini 與工具

### 核心工具

| Tool | 用途 | 執行方式 |
| --- | --- | --- |
| `search_web` | 以 Tavily 搜尋補充即時來源 | 僅在設定 Tavily API key 時提供；結果以 `WHEN_IDLE` 回傳 |
| `find_place` | 以 Google 地圖查詢地點、地址、評分與營業狀態 | 僅在設定 Google Maps API key 時提供；可選用目前位置作為 5 公里偏好範圍；結果以 `WHEN_IDLE` 回傳，側欄同時顯示地點卡片 |
| `analyze_youtube_video` | 分析公開 YouTube 影片與指定時間片段 | 輔助模型（預設 Gemini 3.5 Flash-Lite），非同步執行 |
| `get_source_outline` / `search_source` / `read_source_section` | 查看來源大綱、搜尋全文、讀取指定段落 | 僅閱讀模式提供；只讀取本機保存的來源，不連網、不讀取網頁 |
| `set_avatar_emotion` | 設定 Avatar 情緒 | `NON_BLOCKING`，不阻塞語音 |
| `play_avatar_gesture` | 播放 Avatar 手勢 | `NON_BLOCKING`，不阻塞語音 |

### Side panel Workspace Tools

使用者在 side panel 按下「啟用瀏覽器工具」並同意 optional permissions 後，才會把以下工具宣告提供給 Gemini：

- 查詢：`list_open_tabs`、`search_history`、`search_bookmarks`、`list_reading_list`、`list_downloads`
- 可能改變狀態：`activate_tab`、`add_bookmark`、`add_to_reading_list`、`download_file`、`navigate_tab`、`close_tab`

所有 mutation tool 都會先在 side panel 顯示目標與允許／拒絕按鈕。拒絕或取消時只回傳取消結果，不會執行 Chrome API。

### 表單工具

與瀏覽器工具一起啟用，只作用在目前視窗的作用中分頁，且需要已授權該網站的存取（按過「網頁全文」或「選取網頁區塊」並允許）。

- `inspect_form_fields`（唯讀）：列出主框架中可見的輸入框、下拉選單、核取方塊、單選群組與多行文字，附 `f1` 這類 ref、標籤、是否必填、目前值與選項。
- `fill_form_fields`（需確認）：依 ref 填值。先以 dry run 解析欄位，確認卡片列出「欄位：新值」與無法填寫的原因；按下確認後，才對同一分頁、同一網址實際填寫。網址已改變時不填任何欄位。
- 以 ISOLATED world 直接設定值並派發 `input`／`change` 事件，React 等受控元件也能正確更新狀態；超過 `maxlength` 會截斷並回報。
- 安全界線：不送出表單、不按任何按鈕；密碼、信用卡、驗證碼、身分證等敏感欄位不回傳目前值，也一律拒絕填寫；不處理 iframe 內的表單。

## 技術棧

| 類別 | 技術 | 版本或設定 | 用途 |
| --- | --- | --- | --- |
| Extension | Chrome Manifest V3 | Chrome 120+ | Side Panel、service worker、optional permissions |
| Live model | `gemini-4-live` | 固定 allowlist | 即時雙向語音與文字對談 |
| Search API | Tavily Search | 使用者自備 API key（選填） | 網路搜尋（`search_depth: basic`，每次 1 credit） |
| Maps API | Google Places API (New) Text Search | 使用者自備 API key（選填，需在 Google Cloud 啟用 Places API (New)） | 地圖查詢（`find_place`） |
| Auxiliary model | `gemini-3.5-flash-lite` | 預設值，可在設定表單修改 | YouTube 分析與記憶整理 |
| 3D | Three.js | `^0.178.0` | WebGL 場景、動畫與音訊視覺化 |
| VRM | `@pixiv/three-vrm` | `^3.4.0` | 載入與更新 VRM Avatar |
| 真人 Avatar | WebGL 網格變形 + 本機 WebP 表情圖 | Deskmate 的 Luna | 12 種表情、嘴型、眨眼、眼神、呼吸與微晃、跟著指標轉頭、點擊反應 |
| File parsing | PDF.js、OpenCC | vendor 目錄內嵌 | PDF 文字抽取與簡體轉臺灣繁體中文 |
| Build | Vite | `^7.1.5` | 打包 side panel 與 service worker |
| Test | Node.js test runner | Node.js 20.19+ 或 22.12+ | 單元與靜態驗證 |

## 安裝與建置

Vite 會解析 Three.js 與 VRM 的 bare module imports，因此 Chrome extension 必須載入建置後的 `dist`，不要直接載入專案根目錄。

### 1. 安裝依賴並驗證

```powershell
cd D:\SideProject\PageAsk
npm ci
npm test
npm run check
```

### 2. 建置 extension

```powershell
npm run build
```

`npm run check` 只驗證 Vite build；`npm run build` 會再執行 `scripts/copy-static.mjs`，把 manifest、content picker、vendor、圖示與 VRM 資產複製到建置結果。建置結果位於：

```text
dist/
```

### 3. 載入 Chrome

1. 開啟 `chrome://extensions/`。
2. 啟用「開發人員模式」。
3. 點擊「載入未封裝項目」。
4. 選擇專案下的 `dist/`。
5. 開啟 PageAsk side panel，在設定中輸入 Gemini API key（需要網路搜尋時再填 Tavily API key，需要地圖查詢時再填 Google Maps API key），使用「測試並儲存」。

修改程式後重新執行 `npm run build`，再回到 `chrome://extensions/` 按下 extension 的重新載入按鈕。

## 權限

### 安裝時必要權限

- `storage`：保存設定、記憶、歷史紀錄與 session source
- `sidePanel`：提供主工作區
- `activeTab`、`scripting`：使用者明確要求時，對目前頁面注入區塊選取器、結構化擷取器與表單工具
- `contextMenus`：提供反白文字右鍵選單
- Gemini API host permission：連線至 Gemini Live 與輔助模型

### 使用時才要求的 optional permissions

- `tabs`：讀取與切換分頁
- `history`：搜尋瀏覽歷史
- `bookmarks`：搜尋與建立書籤
- `readingList`：讀取與加入 Reading List
- `downloads`：查詢與啟動下載
- `http://*/*`、`https://*/*`：只在使用者按下「網頁全文」或「選取網頁區塊」時申請；表單工具沿用這項授權，未授權時只回傳錯誤，不會自行申請

權限請求只由 side panel 的使用者操作觸發，不會由 Gemini tool 自動申請。Chrome 內建頁面、擴充功能頁面與 Chrome Web Store 不允許注入區塊選取器。

## 資料與隱私

- Gemini、Tavily 與 Google Maps API key 未加密保存在 `chrome.storage.local`，只適合個人裝置使用。
- 目前來源保存在 `chrome.storage.session`，Chrome 重啟後會清除。來源超過 Live 上限時，全文（最多 600,000 字）也一併保存在這裡供來源閱讀工具使用，同樣不會寫入磁碟。
- 頁面資訊只取自網頁本身的 meta 標籤與 JSON-LD，不會另外連網查詢。
- Side panel 隱藏或卸載時，若沒有進行中的對談／記憶整理，暫存來源與當前字幕會清除；歷史、設定與長期記憶不受影響。
- 陪伴模式長期記憶、歷史紀錄與設定保存在本機 extension storage。
- 原始檔案會先在瀏覽器本機抽取文字，不會上傳至 Gemini Files API；抽取結果才會送往 Gemini。
- 字幕、音訊、網路搜尋工作與 Live session handle 只存在記憶體；逐字稿在使用者結束對談後才用於歷史紀錄與記憶整理。
- 瀏覽器 tools 只在使用者授權後啟用；會改變瀏覽器狀態的操作仍需要逐項確認。
- 表單工具會把目前欄位值送給 Gemini，但敏感欄位（密碼、信用卡、驗證碼、身分證等）只回報欄位存在，不讀取值，也不允許填寫；PageAsk 不會送出表單。

## 專案結構

```text
PageAsk/
├── background.js                 # MV3 service worker 與 Chrome API
├── content-picker.js              # 網頁區塊選取器
├── sidepanel.html / sidepanel.js # 主工作區
├── styles.css                    # Side panel 樣式
├── js/
│   ├── constants.js              # 模型、聲線、storage 與來源 token 上限
│   ├── gemini.js                 # Gemini Live 與非同步 tools
│   ├── audio.js                  # 麥克風與音訊播放
│   ├── audio-capture-worklet.js  # 麥克風 AudioWorklet
│   ├── screen-share.js           # 螢幕／鏡頭影格擷取
│   ├── file-parser.js             # PDF、文字、JSON 來源解析
│   ├── history.js                # 對談歷史建立、搜尋與匯出
│   ├── memory.js                 # 記憶 token 預算與會後整理
│   ├── transcript.js              # 串流字幕合併與工具回覆過濾
│   ├── traditional-chinese.js    # 簡體中文 STT 轉換
│   ├── browser-tools.js          # 瀏覽器 tools 宣告與安全驗證
│   ├── form-tools.js             # 表單查看／填寫工具
│   ├── source.js                 # 來源標準化與上限
│   ├── page-extract.js           # 結構化網頁擷取（注入網頁執行）
│   ├── page-metadata.js          # 頁面 metadata 與 JSON-LD 整理
│   ├── source-reader.js          # 來源大綱、段落讀取與搜尋工具
│   ├── storage.js                # settings、memory、history、source
│   ├── avatar/
│   │   ├── emotions.js           # Avatar 情緒 tool
│   │   ├── gestures.js           # Avatar 手勢 tool 與動作播放器
│   │   ├── lip-sync.js            # 音訊輸出分析與 viseme
│   │   ├── state-machine.js       # idle/listening/thinking/speaking 狀態
│   │   ├── true-man-avatar-controller.js # Luna 真人模式 controller
│   │   ├── luna-motion.js        # 彈簧、呼吸、網格變形與選圖規則（移植自 Deskmate）
│   │   └── vrm-avatar-controller.js # Three.js / VRM controller
├── avatars/sha.vrm               # 預設 Avatar 資產
├── avatars/luna/                  # 真人模式的 Luna 表情 WebP（來源見 SOURCE.md）
├── tools/true-man-harness.html   # 真人 Avatar 本機驗證頁（以 http server 開啟 repo 根目錄）
├── tools/import-luna-deskmate.py # 將 Deskmate 的 Luna sprite 轉成 WebP 複製進來
├── scripts/copy-static.mjs       # 複製 manifest、vendor 與資產至 dist
├── vite.config.js                # Vite 多 entry build 設定
├── tests/                        # Node.js tests
├── vendor/                       # PDF.js、OpenCC 與第三方授權檔
└── dist/                         # npm run build 產物，不納入版本控制
```

## 限制

- 需要 Chrome 120+；Reading List API 從 Chrome 120 開始支援。
- 單一檔案上限 10 MiB；放進 Live 上下文的來源另有 60,000 Unicode 字元的絕對防護上限。
- 來源會以 token 估算控管：約 16,000 tokens 起顯示長來源警告，最多約 20,000 tokens 放進 Live 上下文；超出部分保留在本機（最多 600,000 字），由模型透過來源閱讀工具按需讀取。
- 結構化擷取只讀取主框架與 open Shadow DOM，不讀取 iframe；以 `display: none` 收合的內容（例如未展開的手風琴）不會納入。
- 表單工具只支援原生 `input`／`select`／`textarea`，不支援 iframe 內表單與 `contenteditable` 編輯器。
- VRM 模式需要 WebGL；真人模式沒有 WebGL 時仍可顯示，但沒有呼吸與轉頭等變形動作。任一 Avatar 載入失敗時，Live 語音／文字功能仍可使用。
- 目前不支援 Office 檔案、OCR、圖片／影音檔案來源、多來源累加與雲端記憶同步。
- 直接關閉 side panel 或瀏覽器不會保證建立歷史紀錄，也不會執行未完成的會後記憶整理。

## 測試

需要 Node.js 20.19+ 或 22.12+：

```powershell
cd D:\SideProject\PageAsk
npm test
npm run check
npm run build
```

測試涵蓋：

- PCM 音訊轉換、AudioWorklet 與文字模式
- 檔案解析、PDF 頁序、來源大小與 URL 驗證
- Gemini 4 Live setup、VAD、compression、resumption、重連與 `NON_BLOCKING` tools
- 網路搜尋、YouTube、`WHEN_IDLE` function response 與取消流程
- Avatar tools 靜默執行、字幕工具資訊過濾
- optional permissions、瀏覽器工具安全 URL 與 mutation confirmation
- 頁面 metadata／JSON-LD 整理、來源切段、大綱、段落讀取、搜尋與截斷來源的 Live 脈絡
- 表單工具參數驗證、確認卡片內容、注入函式可序列化，以及 dry run → 確認 → 填寫的順序
- history、memory、settings migration、字幕串流合併與繁體中文轉換
- Vite build 後 manifest、entry points 與 web-accessible resources

## 常見問題

### 為什麼要載入 `dist`，不能直接載入 PageAsk 根目錄？

原始碼使用 Vite 解析 Three.js 與 VRM module。`npm run build` 會將 module、HTML、service worker 與靜態資產整理成 Chrome 可直接載入的 `dist`。

### 為什麼看不到歷史、書籤或下載工具？

這些屬於 optional permissions。請在 side panel 按下「啟用瀏覽器工具」並允許對應權限；未授權時不會把這些 tools 宣告給 Gemini。

### 為什麼新增書籤、下載或關閉分頁前還要再確認？

這些操作會改變瀏覽器狀態。PageAsk 會先顯示確認卡片，只有使用者按下允許後，service worker 才會呼叫 Chrome API。

### 來源顯示「已截斷」，模型還能回答後面的內容嗎？

可以。Live 上下文只放前段與完整大綱，模型會用 `search_source` 或 `get_source_outline` 找到段落，再用 `read_source_section` 讀取後回答。工具區會顯示它讀了哪些段落。

### 為什麼表單工具說沒有網站存取權限？

表單工具不會自行申請權限。請先在該網頁按「網頁全文」或「選取網頁區塊」並允許存取，再請 PageAsk 填表。

### PageAsk 可以幫我送出表單或填密碼嗎？

不行。PageAsk 只填欄位值，不按任何按鈕，也不送出表單；密碼、信用卡、驗證碼、身分證等敏感欄位一律請使用者自行輸入。

### Avatar 載入失敗時還能使用 PageAsk 嗎？

可以。VRM controller 會將錯誤顯示在 Avatar stage，Live 的語音、文字、字幕與工具功能仍可使用。

### 哪些本機檔案可以加入閱讀來源？

目前支援 PDF、TXT、Markdown、CSV 與 JSON。PDF 只抽取可選取的文字；掃描影像、OCR、Office 檔案與圖片／影音檔案尚未支援。

## 相關資源

- [網頁擷取、來源閱讀與表單工具設計說明](docs/page-context-and-form-tools.md)
- [Gemini Live API tools](https://ai.google.dev/gemini-api/docs/live-api/tools)
- [Gemini Live API](https://ai.google.dev/gemini-api/docs/live)
- [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- [Chrome Permissions API](https://developer.chrome.com/docs/extensions/reference/api/permissions)
- [Chrome Reading List API](https://developer.chrome.com/docs/extensions/reference/api/readingList)
- [Three.js](https://threejs.org/docs/)
- [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)
