// 存檔：share 為 true 且支援時用分享表單，否則用 <a download>。回傳 "shared" | "downloaded" | "cancelled"。
export async function saveFile(blob, filename, { share = false, title = filename, nav = globalThis.navigator, doc = globalThis.document } = {}) {
  if (share && typeof nav?.share === "function" && typeof nav?.canShare === "function" && typeof File === "function") {
    const file = new File([blob], filename, { type: blob.type });
    if (nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title });
        return "shared";
      } catch (error) {
        if (error?.name === "AbortError") return "cancelled";
        // 其他錯誤（例如需要使用者手勢）改走下載。
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return "downloaded";
}
