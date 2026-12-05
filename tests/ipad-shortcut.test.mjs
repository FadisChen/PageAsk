import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SCRIPT = readFileSync(new URL("../ipad/shortcuts/extract.js", import.meta.url), "utf8");

// 最小假 DOM：element 有 innerText、可 clone，clone 內含 removable 子節點時 querySelectorAll 會回傳它們。
function fakeElement(text, { removable = [] } = {}) {
  const element = {
    removed: false,
    parent: null,
    children: [],
    attrs: {},
    cloneCount: 0,
    cloneNode() {
      element.cloneCount += 1;
      const items = removable.map((junk) => ({ junk, remove() { this.removed = true; } }));
      const clone = fakeElement(removable.reduce((acc, junk) => acc.replace(junk, ""), text), {});
      clone.querySelectorAll = () => items;
      clone.removableItems = items;
      return clone;
    },
    querySelectorAll() { return []; },
    appendChild(child) { child.parent = element; element.children.push(child); return child; },
    setAttribute(name, value) { element.attrs[name] = value; },
    remove() { element.removed = true; },
  };
  Object.defineProperty(element, "innerText", { get: () => text });
  return element;
}

function run({ selection = "", title = "測試頁", url = "https://example.com/p", elements = {}, bodyText = "" } = {}) {
  const body = fakeElement(bodyText);
  const outputs = [];
  const appended = [];
  const context = {
    completion: (value) => outputs.push(value),
    location: { href: url },
    window: { getSelection: () => ({ toString: () => selection }) },
    document: {
      title,
      body,
      documentElement: body,
      createElement: () => fakeElement(""),
      querySelector: (selector) => (selector === "body" ? body : elements[selector] || null),
    },
  };
  body.appendChild = (child) => { appended.push(child); return child; };
  vm.runInNewContext(SCRIPT, context);
  return { outputs, appended };
}

test("the shortcut script is self-contained and ends with completion()", () => {
  assert.doesNotMatch(SCRIPT, /^\s*(import|export)\s/m);
  assert.match(SCRIPT, /completion\(/);
});

test("a selection is sent as web-selection", () => {
  const { outputs } = run({ selection: "  被反白的段落  ", bodyText: "不該被使用" });
  assert.equal(outputs.length, 1);
  assert.deepEqual(JSON.parse(outputs[0]), {
    type: "pageask-source",
    version: 1,
    source: { kind: "web-selection", title: "測試頁", url: "https://example.com/p", text: "被反白的段落" },
  });
});

test("without a selection the page text comes from article first", () => {
  const long = "文章正文".repeat(30);
  const { outputs } = run({ elements: { article: fakeElement(long), main: fakeElement("main 內容".repeat(30)) }, bodyText: "body" });
  const payload = JSON.parse(outputs[0]);
  assert.equal(payload.source.kind, "web-page");
  assert.equal(payload.source.text, long);
});

test("short article falls through to main, then body; clone nodes are cleaned and detached", () => {
  const mainText = "主要內容".repeat(30);
  const main = fakeElement(mainText + "NAV", { removable: ["NAV"] });
  const { outputs, appended } = run({ elements: { article: fakeElement("太短"), main }, bodyText: "body" });
  assert.equal(JSON.parse(outputs[0]).source.text, mainText);
  assert.equal(main.cloneCount, 1);
  // 暫時掛上的容器一定會被移除。
  assert.ok(appended.length >= 1);
  assert.ok(appended.every((host) => host.removed));
});

test("falls back to body when no content element matches", () => {
  const { outputs } = run({ bodyText: "只有 body 的內容" });
  assert.equal(JSON.parse(outputs[0]).source.text, "只有 body 的內容");
});

test("text is truncated to 200,000 characters (by code point)", () => {
  const { outputs } = run({ selection: "😀".repeat(200005) });
  const text = JSON.parse(outputs[0]).source.text;
  assert.equal(Array.from(text).length, 200000);
});

test("failures still call completion with an empty page payload", () => {
  const body = fakeElement("");
  const outputs = [];
  const context = {
    completion: (value) => outputs.push(value),
    location: { href: "https://example.com" },
    window: { getSelection() { throw new Error("blocked"); } },
    document: { title: "t", body, querySelector: () => null, createElement: () => fakeElement("") },
  };
  vm.runInNewContext(SCRIPT, context);
  assert.equal(outputs.length, 1);
  assert.equal(JSON.parse(outputs[0]).source.text, "");
});
