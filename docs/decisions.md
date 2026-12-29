# 決定、已知問題與實測

## 決定

| 決定 | 理由 | 重新考慮的條件 |
|---|---|---|
| 自己畫 SVG，不用 Cytoscape／dagre | 沒有編輯功能，只需畫樹；省約 700 KB vendor，匯出即畫面本身 | 需要拖動節點、編輯或非樹狀圖 |
| 用 `generateContent` 與輔助模型 | 沿用既有呼叫方式與設定 | 模型不再支援 `responseSchema` |
| 只保留最後一張 | 使用者未選歷史紀錄 | 使用者要求歷史紀錄 |
| 不提供 Mermaid | 使用者未選 | 使用者要貼到其他工具 |
| iPad 放大用全螢幕對話框 | PWA 開新視窗可能讀不到資料並讓對談進背景 | 實機確認新視窗可行 |
| 語音工具只回傳標題與摘要 | 節點占用 Live context，且口語用不到 | 需要模型逐節點解說 |
| iPad 備份不含心智圖 | 可由來源重新產生 | 使用者要求 |

## 已知問題

- 心智圖內容（標題、摘要、節點）保存在本機，清除來源不會清掉它。
- 來源或逐字稿會傳送到 Gemini API。

## 實測結果

2026-12-29，Gemini API 與 Live WebSocket 皆以假資料攔截。

- `npm test`：255 項全部通過。原有 2 項過時的斷言（模型清單順序、已移除的輸入框提示）一併修正。`ipad-pages.yml` 會先跑 `npm test`，失敗時 iPad 版不會部署。
- `npm run build`、`npm run build:ipad`：通過；`dist/background.js` 不含 OpenCC。
- 瀏覽器實測（Playwright + Chromium）：擴充版（側欄以分頁開啟 `sidepanel.html`）與 iPad 版（靜態伺服器提供 `ipad/dist`，停用 service worker）的檢查全部通過：來源圖、逐字稿圖、語音工具呼叫、取消、錯誤、縮放平移、SVG／PNG 下載、放大、重開、再次觸發、雙指縮放（模擬 pointer 事件）、陪伴模式、320 px 對話框、console 無非預期錯誤。

未驗證：真實 Gemini API 與 Live 語音觸發、實際側邊欄內的版面、iPad 實機（含分享表單與全螢幕的安全區）。
