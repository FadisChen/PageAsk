# PageAsk（小書僮）

Gemini Live 閱讀與陪伴助理：Chrome 擴充版與 iPad PWA，共用 `js/`。

## 文件

| 何時 | 讀哪一份 |
|---|---|
| 改模組邊界、資料流、storage、API 呼叫或錯誤處理前 | `docs/architecture.md` |
| 改使用者看得到的行為、或確認是否完成前 | `docs/features.md` |
| 想改變既有做法、或遇到奇怪現象時 | `docs/decisions.md` |
| 改 iPad 版前 | `ipad/IMPLEMENTATION.md` |

改到文件描述的行為時，文件與程式放在同一個 commit。

## 指令

- 測試：`npm test`
- 建置：`npm run build`（擴充版載入 `dist/`）、`npm run build:ipad`
