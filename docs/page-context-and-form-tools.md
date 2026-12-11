# 網頁擷取、來源閱讀與表單工具設計說明

本文件說明 PageAsk 如何把網頁轉成 Live 對談來源、如何讓模型按需讀取超出上限的長來源，以及表單工具的執行流程與安全界線。部分做法參考 [AskPage（頁問）](https://github.com/doggy8088/ask-page-extension) 的近似無障礙樹、頁面 metadata 與表單工具，再依 PageAsk 的語音對談情境調整。

## 1. 結構化網頁擷取（`js/page-extract.js`）

### 執行方式

`extractPageContent(options)` 由 service worker 以 `chrome.scripting.executeScript({ func, args })` 注入網頁。Chrome 會把函式轉成字串後在頁面執行，所以函式必須**自給自足**：不可引用模組層級的常數或其他函式。`tests/page-context.test.mjs` 會以 `new Function` 重建函式來檢查這點。

| 入口 | 呼叫方式 | 根節點 |
| --- | --- | --- |
| 網頁全文 | `EXTRACT_PAGE` → `extractPageContent({})` | `article`／`main`／`[role=main]` 中文字最多者（超過 200 字），否則 `body` |
| 選取網頁區塊 | `content-picker.js` 以 `data-pageask-picked="<token>"` 標記元素 → `BLOCK_PICKED` → `extractPageContent({ rootSelector, clearPickedAttribute })` | 使用者點選的元素；擷取後立即移除標記；失敗時退回內容腳本送來的 `innerText` |
| 右鍵反白文字 | 沿用 `info.selectionText` | 不注入 |

### 輸出格式

近似 Markdown 的純文字，讓 Gemini 看得出結構，同時比 HTML 省 token：

| 元素 | 輸出 |
| --- | --- |
| `h1`–`h6`、`role="heading"` | `#`～`######` 標題 |
| `ul`／`ol`／`role="list"` | `- ` 或 `1. `，巢狀清單以兩個空白縮排；`ol[start]` 會延續編號 |
| `table` | `| a | b |`；第一列為 `th` 或位於 `thead` 時加分隔列；單欄或含巢狀表格視為版面用表格，當一般容器處理；最多 300 列 |
| `pre` | 以 ``` 包住，保留原始縮排 |
| `blockquote` | `> ` 前綴 |
| `img[alt]` | `［圖片：alt］` |
| `dd` | 縮排兩格 |
| 連結 | 只保留文字，不輸出網址 |

區塊與行內的判斷以 `getComputedStyle().display` 為準，所以用 `div` 排成一行的版面也會正確合併。結構化來源以 `createActiveSource({ structured: true })` 建立，改用 `normalizeStructuredText()` 保留行首縮排。

### 排除規則

- 一律排除：`script`、`style`、`svg`、`iframe`、影音、`dialog`、表單控制項（`input`／`select`／`textarea`／`button`），以及 `hidden`、`aria-hidden="true"`、`display: none`、`visibility: hidden` 的元素。
- 只在「網頁全文」排除（使用者自己選的區塊不套用）：
  - `nav`、`aside`；不在 `article`／`main` 內的 `header`、`footer`
  - `role` 為 navigation、complementary、contentinfo、banner、search、menu、menubar、toolbar、dialog、alertdialog、tooltip
  - class 或 id 含 cookie、consent、newsletter、share、social、ads、sponsor、breadcrumb 等字詞的區塊；若區塊內有 `h1`／`h2`／`article`／`main` 則保留，避免誤刪正文
- open Shadow DOM 會走訪 `shadowRoot`，`slot` 會展開 `assignedNodes`；closed Shadow DOM 與 iframe 不讀取。

擷取總長以 600,000 字為上限，超過時停止走訪並回傳 `truncated: true`。

## 2. 頁面資訊（`js/page-metadata.js`）

擷取器同時回傳 meta 標籤（最多 120 個）與解析後的 JSON-LD（合計 200,000 字內）。`normalizePageMetadata()` 是純函式，整理成：

- `siteName`、`author`、`published`、`modified`、`description`、`type`、`lang`、`keywords`、`canonical`
- `facts`：JSON-LD 摘要，依類型挑欄位，例如
  - 文章：headline、author、publisher、datePublished、dateModified
  - Product：name、brand、sku、offers（價格、幣別、庫存）、aggregateRating
  - Recipe：份量、時間、食材、步驟
  - Event、FAQPage、HowTo、LocalBusiness、JobPosting 等
  - 略過 WebSite、WebPage、BreadcrumbList 等低資訊量類型；`https://schema.org/InStock` 這類列舉只保留 `InStock`

每個欄位最多 300 字，`facts` 最多 40 條、合計 4,000 字。

頁面資訊放在 Live 來源 `<reference>` 內的【頁面資訊】區塊（仍視為不可信資料），來源卡片則顯示「網站 · 作者 · 日期」。

## 3. 長來源按需閱讀（`js/source-reader.js`）

### 來源物件

| 欄位 | 說明 |
| --- | --- |
| `text` | 放進 Live 上下文的前段，受 `MAX_SOURCE_TOKENS`（20,000）與 `MAX_SOURCE_CHARS`（60,000）限制 |
| `fullText` | 只在 `truncated` 時存在，為完整正規化文字（最多 `MAX_SOURCE_FULL_CHARS` 600,000 字）；`text` 一定是它的前綴 |
| `fullTextTruncated` | 原文連 600,000 字都超過時為 `true` |
| `metadata` | 第 2 節的頁面資訊 |

### 切段

`buildSourceSections()` 依 Markdown 標題切段（略過程式碼區塊內的 `#`）；沒有標題的來源（例如 PDF）依空行切成「段落 N：開頭文字」。單段超過 2,500 tokens 時再依空行切成「（第 N 部分）」。段落編號為 `s1`、`s2`…，以字元位置對應全文，並標示 `in_context`（是否已在 Live 上下文中）。

### 工具

只在閱讀模式宣告，全部唯讀，只讀取側欄目前的來源，不連網也不讀網頁：

| 工具 | 回傳 |
| --- | --- |
| `get_source_outline` | 段落清單（最多 200 段）、總 token、上下文內 token、是否截斷 |
| `search_source` | 最多 6 個命中段落與前後文。先比對完整片語，多個關鍵字時要求至少命中兩個；都沒有時以中文雙字片段比對（命中率 ≥ 60%，標示 `approximate`） |
| `read_source_section` | 指定段落全文與前後段落編號 |

來源被截斷時，`buildSourceContext()` 會在 Live 脈絡中加入截斷提示與【完整大綱】，未載入段落標示「（未載入）」，引導模型先查再答。iPad 版共用同一組工具。

## 4. 表單工具（`js/form-tools.js`）

### 啟用條件

- 與瀏覽器工具一起宣告（需要 `tabs` optional permission，才能取得分頁網址）。
- 執行時由 service worker 確認目前分頁為 http/https，且已有該網站的 host permission。PageAsk 不會在工具中自行申請權限；使用者需先按「網頁全文」或「選取網頁區塊」授權。
- `EXECUTE_FORM_TOOL` 訊息只接受 PageAsk 擴充功能頁面送出，內容腳本與網頁無法觸發。

### `inspect_form_fields`

注入 `collectFormFields()`，在主框架（含 open Shadow DOM）列出可見的原生欄位，最多 150 個：

- 每個欄位以 `data-pageask-field="fN"` 標記，作為之後填寫的 ref；每次 inspect 會先清除舊標記再重新編號。
- 單選按鈕依 `name` 合併成一個群組欄位，選項帶 `checked`；下拉選單列出最多 50 個選項。
- 標籤來源依序為 `<label>`（排除其中的控制項文字）、`aria-labelledby`、`aria-label`、`title`，最後才看前一個兄弟節點或同列前一格。
- 自訂樣式的核取方塊常把原生元素藏起來，此時改看它的 `<label>` 是否可見。

### `fill_form_fields`

```mermaid
sequenceDiagram
  participant M as Gemini Live
  participant P as Side panel
  participant W as Service worker
  participant T as 網頁（ISOLATED world）
  M->>P: fill_form_fields(fields)
  P->>P: normalizeFillArgs 驗證
  P->>W: EXECUTE_FORM_TOOL dryRun
  W->>T: applyFormFields(fields, { dryRun: true })
  T-->>P: 每個欄位的標籤、解析後的值或錯誤
  P->>P: 確認卡片：欄位：新值
  P->>W: 確認後 EXECUTE_FORM_TOOL（同 tabId、expectedUrl）
  W->>W: 網址改變則中止
  W->>T: applyFormFields(fields)
  T-->>M: 結果與「表單尚未送出」提醒
```

- 參數：最多 40 個 `{ ref, value }`，ref 必須是 `fN` 格式且不重複，值最多 5,000 字。
- 文字欄位：在 ISOLATED world 直接設定 `value`，再派發 `input`、`change` 並 focus／blur。主世界中 React 等框架包裝的 value setter 在 ISOLATED world 看不到，所以框架的 value tracker 仍是舊值，收到事件後會視為真正的使用者輸入。設定後讀回比對，瀏覽器拒絕的值（例如數字欄位填文字）會回報失敗；超過 `maxlength` 會先截斷並回報。
- 下拉選單：依 value、完整顯示文字、部分顯示文字依序比對；多選以逗號或頓號分隔。
- 核取方塊、單選按鈕：狀態不同時呼叫 `click()`，與使用者操作一樣觸發框架事件。
- 停用或唯讀的欄位、找不到的 ref、對不上的選項都會個別回報，不影響其他欄位。

### 安全界線

- 不送出表單、不按任何按鈕，回傳結果會提醒模型請使用者自行檢查並送出。
- 敏感欄位：`type=password`、`autocomplete` 為密碼／一次性驗證碼／信用卡，或名稱、id、placeholder、標籤符合密碼、信用卡、卡號、CVV、驗證碼、PIN、身分證、SSN、帳戶號碼等字詞。這類欄位在 inspect 時只標示 `sensitive: true`、不回傳值，fill 一律拒絕；inspect 與 fill 各自獨立判斷。
- 系統提示要求模型只填使用者提供或同意的資料，不自行編造個人資料；欄位標籤視為不可信網頁內容。

### 已知限制

- 不處理 iframe 內的表單（例如嵌入式付款或登入框）。
- 不支援 `contenteditable` 與以 `div` 自製的輸入元件。
- 欄位 ref 存在 DOM 屬性上，SPA 重新渲染元素後會失效，此時工具會請模型重新 inspect。

## 5. 測試與驗證

- `tests/page-context.test.mjs`：metadata 整理、來源切段、截斷來源的大綱／讀取／搜尋、Live 脈絡內容、擷取器可序列化。
- `tests/form-tools.test.mjs`：fill 參數驗證、確認卡片文字、工具摘要、注入函式可序列化、side panel 先 dry run 再確認再填寫的順序。
- 開發時另以 Playwright 在 Chromium 驗證：擷取器處理標題、巢狀清單、表格、隱藏元素、Shadow DOM 與 JSON-LD；表單工具在 ISOLATED world 填寫一般表單與 React 18 受控元件（文字、下拉、核取、單選），並確認經 esbuild minify 後仍可執行。
