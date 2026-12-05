// PageAsk 捷徑：貼進「在網頁上執行 JavaScript」動作。
// 有反白文字就擷取反白（web-selection），否則擷取整頁正文（web-page），
// 把 pageask-source JSON 交給 completion()，後面的「拷貝到剪貼簿」動作就能直接複製。
// 注意：本檔不使用 import／export，必須維持自包含；格式與 ipad/userscript/pageask.user.js 相同。
(function () {
  var MAX_CHARS = 200000;
  var REMOVE_SELECTOR = "nav, header, footer, aside, script, style, noscript, form";
  var CONTENT_SELECTORS = ["article", "main", "[role=main]", "body"];

  function truncateText(text, limit) {
    var chars = Array.from(String(text == null ? "" : text));
    return chars.length > limit ? chars.slice(0, limit).join("") : chars.join("");
  }

  function buildPayload(kind, title, url, text) {
    return JSON.stringify({
      type: "pageask-source",
      version: 1,
      source: { kind: kind, title: String(title || ""), url: String(url || ""), text: truncateText(String(text || "").trim(), MAX_CHARS) },
    });
  }

  // 在畫面外的容器裡處理 clone：脫離文件的節點沒有版面，innerText 會失去換行，
  // 所以暫時掛在螢幕外再讀取，讀完立刻移除，原頁面內容不會被修改。
  function readCleanText(element) {
    var clone = element.cloneNode(true);
    var removable = clone.querySelectorAll(REMOVE_SELECTOR);
    for (var i = 0; i < removable.length; i += 1) removable[i].remove();
    var host = document.createElement("div");
    host.setAttribute("style", "position:fixed;left:-99999px;top:0;width:900px;pointer-events:none;");
    host.appendChild(clone);
    (document.body || document.documentElement).appendChild(host);
    var text = "";
    try {
      text = clone.innerText || clone.textContent || "";
    } finally {
      host.remove();
    }
    return text;
  }

  function pickPageText() {
    for (var i = 0; i < CONTENT_SELECTORS.length; i += 1) {
      var element = document.querySelector(CONTENT_SELECTORS[i]);
      if (!element) continue;
      var text = readCleanText(element).trim();
      // article／main 內容太少時（例如只是頁面中的一小塊），改試下一個選擇器。
      if (text.length >= 80 || i === CONTENT_SELECTORS.length - 1) return text;
    }
    return "";
  }

  function extract() {
    var selection = window.getSelection ? String(window.getSelection()).trim() : "";
    if (selection) return buildPayload("web-selection", document.title, location.href, selection);
    return buildPayload("web-page", document.title, location.href, pickPageText());
  }

  try {
    completion(extract());
  } catch (error) {
    // 空文字會讓 PageAsk 顯示「來源中沒有可供對談的文字」，而不是卡在捷徑裡。
    completion(buildPayload("web-page", document.title, location.href, ""));
  }
})();
