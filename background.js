import { MESSAGE_TYPES, SOURCE_KEY } from "./js/constants.js";
import { createActiveSource } from "./js/source.js";
import { extractPageContent } from "./js/page-extract.js";
import { normalizePageMetadata } from "./js/page-metadata.js";
import {
  applyFormFields,
  collectFormFields,
  FORM_TOOL_NAMES,
  normalizeFillArgs,
} from "./js/form-tools.js";
import {
  BROWSER_TOOL_DECLARATIONS,
  maxResults,
  safeHttpUrl,
} from "./js/browser-tools.js";

const MENU_ID = "pageask-selection";

chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanel();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "用 PageAsk 詢問「%s」",
      contexts: ["selection"],
    });
  });
});

async function configureSidePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Chrome versions without side panel support are handled by the manifest gate.
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText?.trim()) return;
  try {
    // Open the panel first: awaiting storage before open() can outlive the user gesture.
    const opening = tab?.windowId != null
      ? chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => console.warn("PageAsk side panel open failed:", error.message))
      : null;
    const source = createActiveSource({
      kind: "web-selection",
      title: tab?.title || "網頁反白文字",
      url: tab?.url,
      text: info.selectionText,
    });
    await storeAndAnnounce(source);
    await opening;
  } catch (error) {
    console.warn("PageAsk selection failed:", error.message);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!Object.values(MESSAGE_TYPES).includes(message?.type)) return;
  void (async () => {
    try {
      const result = await handleMessage(message, sender);
      sendResponse({ ok: true, ...result });
    } catch (error) {
      sendResponse({ ok: false, error: userFacingError(error) });
    }
  })();
  return true;
});

// These actions touch browser data or inject scripts, so only PageAsk's own pages may request them.
const EXTENSION_PAGE_ONLY = new Set([
  MESSAGE_TYPES.START_BLOCK_PICKER,
  MESSAGE_TYPES.EXTRACT_PAGE,
  MESSAGE_TYPES.EXECUTE_BROWSER_TOOL,
  MESSAGE_TYPES.EXECUTE_FORM_TOOL,
]);

function isExtensionPage(sender) {
  return typeof sender?.url === "string" && sender.url.startsWith(chrome.runtime.getURL(""));
}

async function handleMessage(message, sender) {
  if (EXTENSION_PAGE_ONLY.has(message?.type) && !isExtensionPage(sender)) {
    throw new Error("這項操作只接受來自 PageAsk 側欄的請求。");
  }

  if (message?.type === MESSAGE_TYPES.START_BLOCK_PICKER) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("找不到目前作用中的網頁分頁。");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content-picker.js"] });
    return { status: "picker-started" };
  }

  if (message?.type === MESSAGE_TYPES.EXTRACT_PAGE) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("找不到目前作用中的網頁分頁。");
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPageContent, args: [{}] });
    const page = injection?.result;
    const source = createActiveSource({
      kind: "web-page",
      title: page?.title || tab.title || "網頁全文",
      url: page?.url || tab.url,
      text: page?.text,
      structured: true,
      metadata: normalizePageMetadata(page?.metadata),
    });
    await storeAndAnnounce(source);
    return { source };
  }

  if (message?.type === MESSAGE_TYPES.BLOCK_PICKED) {
    const page = await extractPickedBlock(message, sender);
    const source = createActiveSource({
      kind: "web-block",
      title: message.title || sender.tab?.title || "網頁內容區塊",
      url: message.url || sender.tab?.url,
      text: page?.text || message.text,
      structured: Boolean(page),
      metadata: normalizePageMetadata(page?.metadata),
    });
    await storeAndAnnounce(source);
    return { source };
  }

  if (message?.type === MESSAGE_TYPES.BLOCK_PICK_CANCELLED) {
    // The content script message already reaches the side panel directly.
    return { status: "picker-cancelled" };
  }

  if (message?.type === MESSAGE_TYPES.EXECUTE_BROWSER_TOOL) {
    return { result: await executeBrowserTool(message.name, message.args || {}) };
  }

  if (message?.type === MESSAGE_TYPES.EXECUTE_FORM_TOOL) {
    return { result: await executeFormTool(message) };
  }

  return { status: "ignored" };
}

// 表單工具只作用在目前視窗的作用中分頁（或 side panel 指定的同一個分頁），且必須已有該網站的存取權限。
async function resolveFormTab(tabId) {
  const tab = Number.isInteger(tabId)
    ? await chrome.tabs.get(tabId)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) throw new Error("找不到目前作用中的網頁分頁。");
  if (!/^https?:\/\//i.test(tab.url || "")) throw new Error("表單工具只能用在一般 http/https 網頁。");
  const origin = `${new URL(tab.url).origin}/*`;
  if (!await chrome.permissions.contains({ origins: [origin] })) {
    throw new Error("PageAsk 尚未取得這個網站的存取權限。請先在側欄按「網頁全文」或「選取網頁區塊」並允許存取，再請我填表。");
  }
  return tab;
}

async function executeFormTool(message) {
  const tab = await resolveFormTab(message.tabId);
  if (message.expectedUrl && message.expectedUrl !== tab.url) {
    throw new Error("分頁的網址已改變，沒有填寫任何欄位。請重新查看表單。");
  }
  const target = { tabId: tab.id, frameIds: [0] };
  if (message.name === FORM_TOOL_NAMES.INSPECT) {
    const [injection] = await chrome.scripting.executeScript({ target, func: collectFormFields, args: [{}] });
    return { ...injection?.result, tab_id: tab.id };
  }
  if (message.name === FORM_TOOL_NAMES.FILL) {
    const normalized = normalizeFillArgs({ fields: message.fields });
    if (normalized.error) throw new Error(normalized.error);
    const [injection] = await chrome.scripting.executeScript({
      target,
      func: applyFormFields,
      args: [normalized.fields, { dryRun: message.dryRun === true }],
    });
    return { ...injection?.result, tab_id: tab.id };
  }
  throw new Error("不支援的表單工具。");
}

const PICKED_ATTRIBUTE = "data-pageask-picked";

// 使用者點選區塊後，以同一套結構化抽取器重新讀取該元素；失敗時退回內容腳本送來的 innerText。
async function extractPickedBlock(message, sender) {
  const token = String(message.pickToken || "");
  if (!sender.tab?.id || !/^[a-z0-9]{8,40}$/.test(token)) return null;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
      func: extractPageContent,
      args: [{ rootSelector: `[${PICKED_ATTRIBUTE}="${token}"]`, clearPickedAttribute: PICKED_ATTRIBUTE }],
    });
    const page = injection?.result;
    return page?.scope === "block" && page.text?.trim() ? page : null;
  } catch (error) {
    console.warn("PageAsk structured block extraction failed:", error.message);
    return null;
  }
}

async function executeBrowserTool(name, args) {
  if (!BROWSER_TOOL_DECLARATIONS.some((tool) => tool.name === name)) throw new Error("不支援的瀏覽器工具。");
  switch (name) {
    case "list_open_tabs": {
      const query = Number.isInteger(args.window_id) ? { windowId: args.window_id } : {};
      const tabs = await chrome.tabs.query(query);
      return { tabs: tabs.slice(0, 100).map((tab) => ({ id: tab.id, title: tab.title || "未命名分頁", url: tab.url || "", active: Boolean(tab.active), windowId: tab.windowId })) };
    }
    case "activate_tab": {
      const tab = await requireTab(args.tab_id);
      if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
      return { tab_id: tab.id, title: tab.title || "未命名分頁", url: tab.url || "", activated: true };
    }
    case "search_history": {
      const query = String(args.query || "").trim();
      if (!query) throw new Error("歷史紀錄搜尋需要 query。");
      const entries = await chrome.history.search({ text: query, maxResults: maxResults(args.max_results) });
      return { items: entries.map((entry) => ({ id: entry.id, title: entry.title || "未命名頁面", url: entry.url || "", lastVisitTime: entry.lastVisitTime || null, visitCount: entry.visitCount || 0 })) };
    }
    case "search_bookmarks": {
      const query = String(args.query || "").trim();
      if (!query) throw new Error("書籤搜尋需要 query。");
      const entries = await chrome.bookmarks.search(query);
      return { items: entries.filter((entry) => entry.url).slice(0, maxResults(args.max_results)).map((entry) => ({ id: entry.id, title: entry.title || "未命名書籤", url: entry.url, parentId: entry.parentId })) };
    }
    case "list_reading_list": {
      if (!chrome.readingList?.query) throw new Error("目前 Chrome 版本不支援 Reading List 工具。");
      const query = String(args.query || "").trim().toLocaleLowerCase("zh-TW");
      const entries = await chrome.readingList.query({});
      return { items: entries.filter((entry) => !query || `${entry.title} ${entry.url}`.toLocaleLowerCase("zh-TW").includes(query)).slice(0, 50) };
    }
    case "add_bookmark": {
      const url = requireHttpUrl(args.url);
      const title = String(args.title || url).trim().slice(0, 240);
      const bookmark = await chrome.bookmarks.create({ title, url, ...(args.parent_id ? { parentId: String(args.parent_id) } : {}) });
      return { created: true, id: bookmark.id, title: bookmark.title, url: bookmark.url };
    }
    case "add_to_reading_list": {
      if (!chrome.readingList?.addEntry) throw new Error("目前 Chrome 版本不支援 Reading List 工具。");
      const url = requireHttpUrl(args.url);
      const title = String(args.title || url).trim().slice(0, 240);
      await chrome.readingList.addEntry({ title, url, hasBeenRead: false });
      return { added: true, title, url };
    }
    case "list_downloads": {
      const query = String(args.query || "").trim();
      const options = { limit: 50 };
      if (query) options.query = [query];
      const entries = await chrome.downloads.search(options);
      return { items: entries.map((entry) => ({ id: entry.id, filename: entry.filename || "", url: entry.url || "", state: entry.state, bytesReceived: entry.bytesReceived, totalBytes: entry.totalBytes, error: entry.error || null })) };
    }
    case "download_file": {
      const url = requireHttpUrl(args.url);
      const filename = String(args.filename || "").trim().replace(/[\\/:*?"<>|]/g, "_").slice(0, 240);
      const id = await chrome.downloads.download({ url, ...(filename ? { filename, saveAs: false } : { saveAs: false }) });
      return { started: true, download_id: id, url, filename: filename || null };
    }
    case "navigate_tab": {
      const url = requireHttpUrl(args.url);
      const tab = await requireTab(args.tab_id);
      const updated = await chrome.tabs.update(tab.id, { url });
      return { navigated: true, tab_id: updated.id, url: updated.url || url };
    }
    case "close_tab": {
      const tab = await requireTab(args.tab_id);
      await chrome.tabs.remove(tab.id);
      return { closed: true, tab_id: tab.id };
    }
    default: throw new Error("不支援的瀏覽器工具。");
  }
}

async function requireTab(value) {
  const tabId = Number(value);
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error("需要有效的 tab_id。");
  const tab = await chrome.tabs.get(tabId);
  if (!tab?.id) throw new Error("找不到指定分頁，可能已經關閉。");
  return tab;
}

function requireHttpUrl(value) {
  const url = safeHttpUrl(value);
  if (!url) throw new Error("只允許 http 或 https 網址。");
  return url;
}

async function storeAndAnnounce(source) {
  await chrome.storage.session.set({ [SOURCE_KEY]: source });
  await announce({ type: MESSAGE_TYPES.SOURCE_UPDATED, source });
}

async function announce(message) {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // The side panel may not be open yet; storage remains the source of truth.
  }
}

function userFacingError(error) {
  const message = error?.message || "操作失敗。";
  if (/chrome:\/\/|edge:\/\/|about:|extensions gallery|Chrome Web Store/i.test(message)) {
    return "這個 Chrome 內建頁面不允許選取內容，請改用一般網頁。";
  }
  if (/Cannot access|Missing host permission|Cannot access contents/i.test(message)) {
    return "PageAsk 尚未取得這個網頁的內容存取權限，請重新按下選取並允許存取。";
  }
  return message;
}
