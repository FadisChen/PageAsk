// fetch() 沒有拿到 HTTP 回應時只會丟 TypeError，瀏覽器不會告訴我們原因；
// 在 iPad 版最常見的原因是第三方服務（Tavily、Google Places）沒有開放 CORS。
export const CORS_ERROR_MESSAGE = "此服務無法從瀏覽器直接連線（可能是 CORS 限制）。";

// Chrome: "Failed to fetch"；Safari: "Load failed"；Firefox: "NetworkError when attempting to fetch resource."
const FETCH_FAILURE_PATTERN = /failed to fetch|load failed|networkerror|network request failed|fetch failed|cors|cross-origin/i;

export function isLikelyCorsError(error) {
  if (!error || typeof error !== "object") return false;
  if (error.name === "AbortError") return false;
  // Tavily／Places 轉成的錯誤代表伺服器有回應，不是 CORS。
  if (error.name === "TavilyError" || error.name === "PlacesError") return false;
  const isTypeError = error instanceof TypeError || error.name === "TypeError";
  if (!isTypeError) return false;
  const message = String(error.message || "").trim();
  return message === "" || FETCH_FAILURE_PATTERN.test(message);
}

// service 例如 "Tavily"；不是 CORS 錯誤時回傳 null，由呼叫端使用原本的錯誤訊息。
export function describeCorsError(error, service = "") {
  if (!isLikelyCorsError(error)) return null;
  return service ? `${service}：${CORS_ERROR_MESSAGE}` : CORS_ERROR_MESSAGE;
}

// 包裝會呼叫第三方服務的函式：CORS 失敗時改丟內容明確的錯誤，其他錯誤原樣丟出。
export function withCorsMessage(task, service = "") {
  return Promise.resolve().then(task).catch((error) => {
    const message = describeCorsError(error, service);
    if (!message) throw error;
    const wrapped = new Error(message);
    wrapped.name = "CorsError";
    wrapped.cause = error;
    throw wrapped;
  });
}
