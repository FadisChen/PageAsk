// 在網頁內以 chrome.scripting.executeScript({ func }) 執行，因此整個函式必須自給自足，
// 不可引用模組內其他識別字。
//
// 產出「近似 Markdown」的結構化文字：保留標題層級、清單、表格、引用與程式碼區塊，
// 排除隱藏元素、表單控制項，以及整頁模式下的導覽、側欄、頁尾等版面區塊。
// 另外回傳頁面 metadata 原始資料（meta 標籤與 JSON-LD），由 js/page-metadata.js 整理。
export function extractPageContent(options = {}) {
  const MAX_CHARS = Number(options.maxChars) > 0 ? Number(options.maxChars) : 600000;
  const MAX_TABLE_ROWS = 300;
  const MAX_JSON_LD_CHARS = 200000;
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "FRAME", "OBJECT",
    "EMBED", "VIDEO", "AUDIO", "MAP", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "OPTION", "HEAD",
    "META", "LINK", "DIALOG",
  ]);
  const LAYOUT_TAGS = new Set(["NAV", "ASIDE"]);
  const LAYOUT_ROLES = new Set([
    "navigation", "complementary", "contentinfo", "banner", "search", "menu", "menubar",
    "toolbar", "dialog", "alertdialog", "tooltip",
  ]);
  const NOISE_PATTERN = /(^|[\s_-])(cookie|cookies|consent|gdpr|newsletter|subscribe|share|sharing|social|advert|advertisement|ads|ad-slot|sponsor|sponsored|breadcrumb|breadcrumbs|skip-link)([\s_-]|$)/i;

  const picked = options.rootSelector ? document.querySelector(options.rootSelector) : null;
  if (picked && options.clearPickedAttribute) picked.removeAttribute(options.clearPickedAttribute);
  const explicit = Boolean(picked);
  const root = picked || chooseRoot();

  let length = 0;
  let truncated = false;
  const styles = new Map();

  function chooseRoot() {
    let best = null;
    let bestLength = 0;
    for (const element of document.querySelectorAll("article, main, [role='main']")) {
      const size = (element.innerText || "").trim().length;
      if (size > bestLength) { best = element; bestLength = size; }
    }
    return best && bestLength > 200 ? best : document.body;
  }

  function styleOf(element) {
    if (!styles.has(element)) {
      let style = null;
      try { style = getComputedStyle(element); } catch { style = null; }
      styles.set(element, style);
    }
    return styles.get(element);
  }

  function attr(element, name) {
    return String(element.getAttribute?.(name) || "");
  }

  function isHidden(element) {
    if (element.hidden || attr(element, "aria-hidden").toLowerCase() === "true") return true;
    const style = styleOf(element);
    if (!style) return false;
    return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse";
  }

  function isLayoutNoise(element) {
    if (explicit) return false;
    const tag = element.tagName;
    if (LAYOUT_TAGS.has(tag)) return true;
    if ((tag === "HEADER" || tag === "FOOTER") && !element.parentElement?.closest("article, main, [role='main']")) return true;
    const role = attr(element, "role").toLowerCase();
    if (LAYOUT_ROLES.has(role)) return true;
    const label = `${attr(element, "class")} ${attr(element, "id")}`;
    return NOISE_PATTERN.test(label) && !element.querySelector("h1, h2, article, main");
  }

  function shouldSkip(element) {
    return SKIP_TAGS.has(element.tagName.toUpperCase()) || isHidden(element) || isLayoutNoise(element);
  }

  function isBlock(element) {
    const display = styleOf(element)?.display || "";
    if (!display) return /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|FIGURE|FIGCAPTION|DETAILS|SUMMARY|ADDRESS|LI|DT|DD|TR|TD|TH|CAPTION|HR)$/.test(element.tagName);
    return !display.startsWith("inline") && display !== "contents";
  }

  function childNodesOf(node) {
    if (node.shadowRoot) return Array.from(node.shadowRoot.childNodes);
    if (node.tagName === "SLOT" && typeof node.assignedNodes === "function") {
      const assigned = node.assignedNodes({ flatten: true });
      if (assigned.length) return assigned;
    }
    return Array.from(node.childNodes);
  }

  function clean(text) {
    return text
      .split("\n")
      .map((line) => line.replace(/[ \t ]+/g, " ").trim())
      .filter((line, index, lines) => line || (index > 0 && lines[index - 1]))
      .join("\n")
      .trim();
  }

  function flush(frame) {
    const text = clean(frame.inline);
    frame.inline = "";
    if (!text) return;
    if (length >= MAX_CHARS) { truncated = true; return; }
    length += text.length + 2;
    frame.blocks.push(text);
  }

  function push(frame, text) {
    if (!text) return;
    frame.blocks.push(text);
  }

  function renderContainer(node) {
    const frame = { blocks: [], inline: "" };
    walkChildren(node, frame);
    flush(frame);
    return frame.blocks;
  }

  function inlineText(node) {
    return renderContainer(node).join(" ").replace(/\s+/g, " ").trim();
  }

  function walkChildren(node, frame) {
    for (const child of childNodesOf(node)) {
      if (length >= MAX_CHARS) { truncated = true; return; }
      visit(child, frame);
    }
  }

  function headingLevel(element) {
    const match = /^H([1-6])$/.exec(element.tagName);
    if (match) return Number(match[1]);
    if (attr(element, "role") === "heading") return Math.min(6, Math.max(1, Number(attr(element, "aria-level")) || 2));
    return 0;
  }

  function indent(blocks, firstPrefix, restPrefix) {
    return blocks
      .map((block, index) => block.split("\n").map((line, lineIndex) => (
        (index === 0 && lineIndex === 0 ? firstPrefix : restPrefix) + line
      )).join("\n"))
      .join("\n");
  }

  function renderList(element) {
    const ordered = element.tagName === "OL";
    let counter = Number(attr(element, "start")) || 1;
    const items = [];
    for (const child of childNodesOf(element)) {
      if (child.nodeType !== 1 || shouldSkip(child)) continue;
      const blocks = renderContainer(child);
      if (!blocks.length) continue;
      const marker = ordered ? `${counter}. ` : "- ";
      counter += 1;
      items.push(indent(blocks, marker, " ".repeat(marker.length)));
    }
    return items.join("\n");
  }

  function cellText(cell) {
    return inlineText(cell).replace(/\|/g, "\\|");
  }

  function renderTable(table, frame) {
    const rows = Array.from(table.rows || []).filter((row) => !isHidden(row)).slice(0, MAX_TABLE_ROWS);
    const width = Math.max(0, ...rows.map((row) => row.cells.length));
    if (width <= 1 || table.querySelector("table")) {
      // 版面用表格：當作一般容器處理。
      walkChildren(table, frame);
      flush(frame);
      return;
    }
    const lines = [];
    rows.forEach((row, index) => {
      const cells = Array.from(row.cells).map(cellText);
      if (!cells.some(Boolean)) return;
      lines.push(`| ${cells.join(" | ")} |`);
      const isHeader = row.parentElement?.tagName === "THEAD" || Array.from(row.cells).every((cell) => cell.tagName === "TH");
      if (index === 0 && isHeader) lines.push(`| ${cells.map(() => "---").join(" | ")} |`);
    });
    const caption = table.caption ? inlineText(table.caption) : "";
    const text = `${caption ? `${caption}\n` : ""}${lines.join("\n")}`;
    length += text.length;
    push(frame, text);
  }

  function visit(node, frame) {
    if (node.nodeType === 3) {
      frame.inline += node.data.replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node;
    if (shouldSkip(element)) return;
    const tag = element.tagName;

    if (tag === "BR") { frame.inline += "\n"; return; }
    if (tag === "IMG") {
      const alt = attr(element, "alt").replace(/\s+/g, " ").trim();
      if (alt.length > 1) frame.inline += ` ［圖片：${alt.slice(0, 120)}］ `;
      return;
    }
    if (tag === "HR") { flush(frame); return; }

    const level = headingLevel(element);
    if (level) {
      flush(frame);
      const text = inlineText(element);
      if (text) push(frame, `${"#".repeat(level)} ${text}`);
      return;
    }
    if (tag === "UL" || tag === "OL" || attr(element, "role") === "list") {
      flush(frame);
      push(frame, renderList(element));
      return;
    }
    if (tag === "TABLE") {
      flush(frame);
      renderTable(element, frame);
      return;
    }
    if (tag === "PRE") {
      flush(frame);
      const code = (element.textContent || "").replace(/\n+$/, "");
      if (code.trim()) {
        length += code.length;
        push(frame, `\`\`\`\n${code}\n\`\`\``);
      }
      return;
    }
    if (tag === "BLOCKQUOTE") {
      flush(frame);
      const blocks = renderContainer(element);
      if (blocks.length) push(frame, blocks.map((block) => block.split("\n").map((line) => `> ${line}`).join("\n")).join("\n>\n"));
      return;
    }
    if (tag === "DD") {
      flush(frame);
      const blocks = renderContainer(element);
      if (blocks.length) push(frame, indent(blocks, "  ", "  "));
      return;
    }
    if (isBlock(element)) {
      flush(frame);
      walkChildren(element, frame);
      flush(frame);
      return;
    }
    walkChildren(element, frame);
  }

  function metaContent(selector) {
    return document.querySelector(selector)?.getAttribute("content")?.trim() || "";
  }

  function collectMeta() {
    const meta = {};
    for (const element of document.querySelectorAll("meta[name], meta[property], meta[itemprop]")) {
      const key = (element.getAttribute("property") || element.getAttribute("name") || element.getAttribute("itemprop") || "").trim().toLowerCase();
      const value = (element.getAttribute("content") || "").trim();
      if (!key || !value || key in meta || key.length > 80) continue;
      meta[key] = value.slice(0, 1000);
      if (Object.keys(meta).length >= 120) break;
    }
    return meta;
  }

  function collectJsonLd() {
    const items = [];
    let total = 0;
    for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
      const text = script.textContent || "";
      if (!text.trim() || total + text.length > MAX_JSON_LD_CHARS) continue;
      total += text.length;
      try { items.push(JSON.parse(text)); } catch { /* 網站常有格式錯誤的 JSON-LD，略過即可。 */ }
    }
    return items;
  }

  function renderRoot(node) {
    // 根節點本身也要經過 visit，使用者直接選取表格或清單時才會保留其結構。
    const frame = { blocks: [], inline: "" };
    visit(node, frame);
    flush(frame);
    return frame.blocks;
  }

  const blocks = root ? renderRoot(root) : [];
  const canonical = document.querySelector("link[rel='canonical']")?.href || "";
  return {
    title: document.title || metaContent("meta[property='og:title']"),
    url: location.href,
    text: blocks.join("\n\n"),
    truncated,
    scope: explicit ? "block" : (root === document.body ? "body" : "main"),
    metadata: {
      lang: document.documentElement.lang || "",
      canonical,
      meta: collectMeta(),
      jsonLd: collectJsonLd(),
    },
  };
}
