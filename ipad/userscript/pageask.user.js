// ==UserScript==
// @name         PageAsk 來源擷取
// @namespace    https://github.com/fadischen/PageAsk
// @version      1.0.0
// @description  在 iPad Safari 擷取整頁、反白文字或選取的網頁區塊，複製成 PageAsk 可以貼上的閱讀來源。
// @match        *://*/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

// 輸出格式與 ipad/shortcuts/extract.js 相同：{ type: "pageask-source", version: 1, source: { kind, title, url, text } }
// 整份腳本自包含、不使用 import／export。Node 環境（沒有 document）時只匯出純函式給測試使用。
(function () {
  "use strict";

  var MAX_CHARS = 200000;
  var REMOVE_SELECTOR = "nav, header, footer, aside, script, style, noscript, form";
  var CONTENT_SELECTORS = ["article", "main", "[role=main]", "body"];
  var HOST_ID = "pageask-userscript-host";
  var POSITION_KEY = "pageask-userscript-position";
  var TOAST_TEXT = "已複製，請切換到 PageAsk 貼上";

  // ---- 純函式 ---------------------------------------------------------------------------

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

  // 區塊選取的狀態：pick 選定元素並清空堆疊；expand 改選 parentElement 並把原元素推進堆疊；shrink 從堆疊取回。
  function createPickerModel(isBoundary) {
    var current = null;
    var stack = [];
    var stop = typeof isBoundary === "function" ? isBoundary : function (element) { return !element.parentElement; };
    return {
      get current() { return current; },
      get depth() { return stack.length; },
      pick: function (element) { current = element || null; stack = []; return current; },
      canExpand: function () { return Boolean(current && !stop(current) && current.parentElement); },
      canShrink: function () { return stack.length > 0; },
      expand: function () {
        if (!this.canExpand()) return current;
        stack.push(current);
        current = current.parentElement;
        return current;
      },
      shrink: function () {
        if (stack.length) current = stack.pop();
        return current;
      },
      reset: function () { current = null; stack = []; },
    };
  }

  if (typeof document === "undefined") {
    if (typeof module !== "undefined" && module.exports) {
      module.exports = { MAX_CHARS: MAX_CHARS, truncateText: truncateText, buildPayload: buildPayload, createPickerModel: createPickerModel };
    }
    return;
  }
  if (document.getElementById(HOST_ID)) return; // 避免重複注入

  // ---- 擷取 -----------------------------------------------------------------------------

  // 脫離文件的節點沒有版面，innerText 會失去換行；暫時把 clone 掛在螢幕外讀取，讀完立刻移除。
  function readCleanText(element) {
    var clone = element.cloneNode(true);
    var removable = clone.querySelectorAll(REMOVE_SELECTOR);
    for (var i = 0; i < removable.length; i += 1) removable[i].remove();
    var holder = document.createElement("div");
    holder.setAttribute("style", "position:fixed;left:-99999px;top:0;width:900px;pointer-events:none;");
    holder.appendChild(clone);
    document.documentElement.appendChild(holder);
    var text = "";
    try {
      text = clone.innerText || clone.textContent || "";
    } finally {
      holder.remove();
    }
    return text;
  }

  function pickPageText() {
    for (var i = 0; i < CONTENT_SELECTORS.length; i += 1) {
      var element = document.querySelector(CONTENT_SELECTORS[i]);
      if (!element) continue;
      var text = readCleanText(element).trim();
      if (text.length >= 80 || i === CONTENT_SELECTORS.length - 1) return text;
    }
    return "";
  }

  function currentSelectionText() {
    return window.getSelection ? String(window.getSelection()).trim() : "";
  }

  // ---- 複製 -----------------------------------------------------------------------------

  function copyWithExecCommand(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("style", "position:fixed;left:-9999px;top:0;opacity:0;font-size:16px;");
    document.documentElement.appendChild(area);
    var saved = window.getSelection && window.getSelection().rangeCount ? window.getSelection().getRangeAt(0) : null;
    var ok = false;
    try {
      area.focus();
      area.select();
      area.setSelectionRange(0, text.length);
      ok = Boolean(document.execCommand && document.execCommand("copy"));
    } catch (error) {
      ok = false;
    }
    area.remove();
    if (saved && window.getSelection) {
      try { window.getSelection().removeAllRanges(); window.getSelection().addRange(saved); } catch (error) { /* 還原選取失敗可忽略 */ }
    }
    return ok;
  }

  // 必須在使用者點擊的同步呼叫鏈中呼叫。
  function copyText(text) {
    var clipboard = navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === "function") {
      try {
        return Promise.resolve(clipboard.writeText(text)).then(function () { return true; }, function () { return copyWithExecCommand(text); });
      } catch (error) { /* 改用備援 */ }
    }
    return Promise.resolve(copyWithExecCommand(text));
  }

  // ---- UI（全部在 Shadow DOM 內） --------------------------------------------------------------

  var STYLE = [
    ":host{all:initial}",
    "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC',sans-serif}",
    ".layer{position:fixed;inset:0;pointer-events:none;z-index:2147483647}",
    ".fab{position:fixed;width:52px;height:52px;border-radius:50%;border:2px solid #fff;background:#255f4e;color:#fff;font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab;padding:0;opacity:.92}",
    ".fab.is-active{background:#a8481f}",
    ".menu{position:fixed;display:flex;flex-direction:column;min-width:150px;background:#fffdf7;border:1px solid #cfc7b2;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.3);overflow:hidden;pointer-events:auto}",
    ".menu button{min-height:48px;padding:0 18px;border:0;border-bottom:1px solid #e4dec9;background:transparent;color:#1d2b25;font-size:16px;text-align:left}",
    ".menu button:last-child{border-bottom:0}",
    ".menu button:active{background:#e8efe9}",
    ".menu[hidden],.toolbar[hidden],.toast[hidden],.outline[hidden]{display:none}",
    ".outline{position:fixed;border:3px solid #e0572a;background:rgba(224,87,42,.12);border-radius:4px;pointer-events:none}",
    ".toolbar{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:stretch;gap:6px;max-width:calc(100vw - 24px);padding:8px;background:rgba(29,43,37,.96);border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:auto}",
    ".toolbar .hint{color:#f3eddf;font-size:13px;line-height:1.3;text-align:center;max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".toolbar .row{display:flex;gap:6px}",
    ".toolbar button{min-width:64px;min-height:48px;padding:0 14px;border:0;border-radius:8px;background:#f3eddf;color:#1d2b25;font-size:16px;font-weight:600}",
    ".toolbar button.primary{background:#3b9a7a;color:#fff}",
    ".toolbar button.danger{background:#6d2b20;color:#fff}",
    ".toolbar button:disabled{opacity:.4}",
    ".toast{position:fixed;left:50%;transform:translateX(-50%);top:calc(16px + env(safe-area-inset-top));max-width:calc(100vw - 32px);padding:12px 18px;border-radius:10px;background:#1d2b25;color:#fff;font-size:15px;box-shadow:0 6px 20px rgba(0,0,0,.35);pointer-events:none}",
    ".toast.is-error{background:#6d2b20}",
  ].join("\n");

  var host = document.createElement("div");
  host.id = HOST_ID;
  host.setAttribute("style", "all:initial;position:fixed;inset:0;width:0;height:0;z-index:2147483647;");
  var shadow = host.attachShadow({ mode: "open" });
  try {
    var sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];
  } catch (error) {
    var styleElement = document.createElement("style");
    styleElement.textContent = STYLE;
    shadow.appendChild(styleElement);
  }

  function make(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  var layer = make("div", "layer");
  var fab = make("button", "fab", "問");
  fab.type = "button";
  fab.setAttribute("aria-label", "PageAsk 來源擷取");
  var menu = make("div", "menu");
  menu.hidden = true;
  var menuItems = [["整頁", "page"], ["反白文字", "selection"], ["選取區塊", "block"]];
  menuItems.forEach(function (item) {
    var button = make("button", "", item[0]);
    button.type = "button";
    button.dataset.action = item[1];
    menu.appendChild(button);
  });
  var outline = make("div", "outline");
  outline.hidden = true;
  var toolbar = make("div", "toolbar");
  toolbar.hidden = true;
  var hint = make("div", "hint", "點一下頁面上的區塊");
  var row = make("div", "row");
  var buttons = {};
  [["expand", "擴大", ""], ["shrink", "縮小", ""], ["confirm", "確認", "primary"], ["cancel", "取消", "danger"]].forEach(function (item) {
    var button = make("button", item[2], item[1]);
    button.type = "button";
    button.dataset.action = item[0];
    buttons[item[0]] = button;
    row.appendChild(button);
  });
  toolbar.appendChild(hint);
  toolbar.appendChild(row);
  var toastElement = make("div", "toast");
  toastElement.hidden = true;
  toastElement.setAttribute("role", "status");
  layer.appendChild(outline);
  layer.appendChild(fab);
  layer.appendChild(menu);
  layer.appendChild(toolbar);
  layer.appendChild(toastElement);
  shadow.appendChild(layer);
  document.documentElement.appendChild(host);

  // ---- 浮動按鈕：可拖曳，位置記在 localStorage --------------------------------------------------

  var FAB_SIZE = 52;
  var EDGE = 8;

  function viewportSize() {
    var viewport = window.visualViewport;
    return { width: viewport ? viewport.width : window.innerWidth, height: viewport ? viewport.height : window.innerHeight };
  }

  function clampPosition(x, y) {
    var size = viewportSize();
    return {
      x: Math.min(Math.max(EDGE, x), Math.max(EDGE, size.width - FAB_SIZE - EDGE)),
      y: Math.min(Math.max(EDGE, y), Math.max(EDGE, size.height - FAB_SIZE - EDGE)),
    };
  }

  function placeFab(x, y) {
    var position = clampPosition(x, y);
    fab.style.left = position.x + "px";
    fab.style.top = position.y + "px";
    return position;
  }

  function loadPosition() {
    try {
      var saved = JSON.parse(localStorage.getItem(POSITION_KEY) || "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved;
    } catch (error) { /* 沒有可用的儲存空間 */ }
    return null;
  }

  function savePosition(position) {
    try { localStorage.setItem(POSITION_KEY, JSON.stringify(position)); } catch (error) { /* 忽略 */ }
  }

  function defaultPosition() {
    var size = viewportSize();
    // 右下角，預留 safe-area 與 Safari 底部工具列；實際 safe-area 由後續 clamp 與使用者拖曳修正。
    return { x: size.width - FAB_SIZE - 16, y: size.height - FAB_SIZE - 72 };
  }

  var fabPosition = placeFab.apply(null, (function () { var p = loadPosition() || defaultPosition(); return [p.x, p.y]; })());
  var drag = null;
  var suppressClick = false;

  fab.addEventListener("pointerdown", function (event) {
    markUiPointer();
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, originX: fabPosition.x, originY: fabPosition.y, moved: false };
    try { fab.setPointerCapture(event.pointerId); } catch (error) { /* 忽略 */ }
  });
  fab.addEventListener("pointermove", function (event) {
    if (!drag || event.pointerId !== drag.id) return;
    var dx = event.clientX - drag.startX;
    var dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    closeMenu();
    fabPosition = placeFab(drag.originX + dx, drag.originY + dy);
    event.preventDefault();
  });
  function endDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) {
      suppressClick = true;
      savePosition(fabPosition);
      setTimeout(function () { suppressClick = false; }, 0);
    }
    drag = null;
  }
  fab.addEventListener("pointerup", endDrag);
  fab.addEventListener("pointercancel", endDrag);
  window.addEventListener("resize", function () { fabPosition = placeFab(fabPosition.x, fabPosition.y); updateOutline(); });

  // ---- 選單 -----------------------------------------------------------------------------

  // 點到按鈕時 iOS 可能已經清掉反白，所以隨時記住最近一次的反白文字。
  var lastSelection = "";
  var uiPointerAt = 0;
  function markUiPointer() { uiPointerAt = Date.now(); }
  document.addEventListener("selectionchange", function () {
    var text = currentSelectionText();
    if (text) lastSelection = text;
    else if (Date.now() - uiPointerAt > 600) lastSelection = "";
  });
  layer.addEventListener("pointerdown", markUiPointer, true);

  function openMenu() {
    var size = viewportSize();
    menu.hidden = false;
    var width = menu.offsetWidth || 160;
    var height = menu.offsetHeight || 150;
    var left = Math.min(Math.max(EDGE, fabPosition.x + FAB_SIZE - width), size.width - width - EDGE);
    var top = fabPosition.y + FAB_SIZE / 2 > size.height / 2 ? fabPosition.y - height - 8 : fabPosition.y + FAB_SIZE + 8;
    menu.style.left = left + "px";
    menu.style.top = Math.min(Math.max(EDGE, top), Math.max(EDGE, size.height - height - EDGE)) + "px";
    fab.classList.add("is-active");
  }
  function closeMenu() {
    menu.hidden = true;
    if (!picking) fab.classList.remove("is-active");
  }

  fab.addEventListener("click", function () {
    if (suppressClick) return;
    if (picking) return cancelPicking();
    if (menu.hidden) openMenu(); else closeMenu();
  });
  // 點選單以外的地方就收起選單（選單開啟時才監聽）。
  document.addEventListener("pointerdown", function (event) {
    if (menu.hidden || event.composedPath().indexOf(host) !== -1) return;
    closeMenu();
  }, true);

  var toastTimer = 0;
  function showToast(message, isError) {
    toastElement.textContent = message;
    toastElement.className = "toast" + (isError ? " is-error" : "");
    toastElement.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastElement.hidden = true; }, 2800);
  }

  function copyAndNotify(json) {
    return copyText(json).then(function (ok) {
      showToast(ok ? TOAST_TEXT : "複製失敗，請長按反白文字後手動複製", !ok);
      return ok;
    });
  }

  menu.addEventListener("click", function (event) {
    var button = event.target.closest ? event.target.closest("button") : null;
    if (!button) return;
    var action = button.dataset.action;
    closeMenu();
    if (action === "block") return startPicking();
    if (action === "selection") {
      var text = currentSelectionText() || lastSelection;
      if (!text) return showToast("請先反白要擷取的文字", true);
      return void copyAndNotify(buildPayload("web-selection", document.title, location.href, text));
    }
    var pageText = pickPageText();
    if (!pageText) return showToast("找不到可擷取的正文", true);
    void copyAndNotify(buildPayload("web-page", document.title, location.href, pageText));
  });

  // ---- 選取區塊 -------------------------------------------------------------------------------

  var picking = false;
  var model = createPickerModel(function (element) { return element === document.body || element === document.documentElement; });

  function describe(element) {
    var name = element.tagName.toLowerCase();
    if (element.id) name += "#" + element.id;
    var length = (element.innerText || element.textContent || "").trim().length;
    return "<" + name + "> · " + length.toLocaleString() + " 字";
  }

  function updateOutline() {
    var element = model.current;
    if (!picking || !element) { outline.hidden = true; return; }
    var rect = element.getBoundingClientRect();
    outline.hidden = false;
    outline.style.left = rect.left + "px";
    outline.style.top = rect.top + "px";
    outline.style.width = rect.width + "px";
    outline.style.height = rect.height + "px";
    hint.textContent = describe(element);
    buttons.expand.disabled = !model.canExpand();
    buttons.shrink.disabled = !model.canShrink();
    buttons.confirm.disabled = false;
  }

  function onPickClick(event) {
    if (event.composedPath().indexOf(host) !== -1) return; // 工具列本身的點擊照常處理
    event.preventDefault();
    event.stopImmediatePropagation();
    var target = event.target;
    if (!target || target.nodeType !== 1) return;
    if (target === document.documentElement) target = document.body || target;
    model.pick(target);
    updateOutline();
  }

  function startPicking() {
    if (picking) return;
    picking = true;
    model.reset();
    hint.textContent = "點一下頁面上的區塊";
    buttons.expand.disabled = true;
    buttons.shrink.disabled = true;
    buttons.confirm.disabled = true;
    toolbar.hidden = false;
    fab.classList.add("is-active");
    document.addEventListener("click", onPickClick, true);
    window.addEventListener("scroll", updateOutline, true);
  }

  function stopPicking() {
    picking = false;
    model.reset();
    outline.hidden = true;
    toolbar.hidden = true;
    fab.classList.remove("is-active");
    document.removeEventListener("click", onPickClick, true);
    window.removeEventListener("scroll", updateOutline, true);
  }

  function cancelPicking() { stopPicking(); }

  toolbar.addEventListener("click", function (event) {
    var button = event.target.closest ? event.target.closest("button") : null;
    if (!button || button.disabled) return;
    var action = button.dataset.action;
    if (action === "expand") { model.expand(); updateOutline(); }
    else if (action === "shrink") { model.shrink(); updateOutline(); }
    else if (action === "cancel") cancelPicking();
    else if (action === "confirm") {
      var element = model.current;
      var text = element ? (element.innerText || element.textContent || "").trim() : "";
      if (!text) return showToast("這個區塊沒有文字，請改選其他區塊", true);
      var json = buildPayload("web-block", document.title, location.href, text);
      stopPicking();
      void copyAndNotify(json);
    }
  });
})();
