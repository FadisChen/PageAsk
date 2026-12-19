# smile_* / surprised_* 說話嘴型

這 6 張 WebP 直接從 YearEndParty（`FadisChen/pages` 的 `YearEndParty/avatars/luna/`）複製，生成與合成方式見該處的 `SMILE_MOUTHS.md`。Deskmate 的 `luna_real_smile_*`、`luna_real_surprised_{small,mid,large}` 用的是同一組圖，所以重跑 `tools/import-luna-deskmate.py` 也會得到這 6 張，只是多經過一次 PNG 轉 WebP。

- `smile_small/mid/large`：excited、amused 共用。兩者的閉嘴微笑同源，疊上去位置吻合。說話時最多只張到 `smile_mid`（`mouthLimit()`）：`smile_large` 露整排牙，像開懷大笑，跟 Luna 的個性不搭。這張檔案先留著，不會載入。
- `surprised_small/mid/large`：surprised 的圓嘴。
- 其他表情說話時疊 `mouth_small/mid/large`。各表情原本的單張 `*_open` 已移除，Deskmate 也一樣。
