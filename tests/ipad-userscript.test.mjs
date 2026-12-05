import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SCRIPT = readFileSync(new URL("../ipad/userscript/pageask.user.js", import.meta.url), "utf8");

function load() {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(SCRIPT, sandbox); // 沒有 document：只匯出純函式
  return sandbox.module.exports;
}

test("metadata block matches the spec", () => {
  for (const line of [
    "// @name         PageAsk 來源擷取",
    "// @match        *://*/*",
    "// @run-at       document-idle",
    "// @noframes",
    "// @grant        none",
  ]) assert.ok(SCRIPT.includes(line), line);
  assert.doesNotMatch(SCRIPT, /^\s*(import|export)\s/m);
});

test("payload format is shared with the shortcut", () => {
  const { buildPayload } = load();
  assert.deepEqual(JSON.parse(buildPayload("web-block", "標題", "https://example.com", "  內文  ")), {
    type: "pageask-source",
    version: 1,
    source: { kind: "web-block", title: "標題", url: "https://example.com", text: "內文" },
  });
});

test("payload text is truncated to 200,000 code points", () => {
  const { buildPayload, MAX_CHARS } = load();
  assert.equal(MAX_CHARS, 200000);
  const text = JSON.parse(buildPayload("web-page", "t", "u", "字".repeat(200100))).source.text;
  assert.equal(Array.from(text).length, 200000);
});

test("picker model: expand pushes onto the stack and shrink restores", () => {
  const { createPickerModel } = load();
  const root = { name: "body", parentElement: null };
  const section = { name: "section", parentElement: root };
  const paragraph = { name: "p", parentElement: section };
  const model = createPickerModel((element) => element === root);

  assert.equal(model.canExpand(), false);
  model.pick(paragraph);
  assert.equal(model.canShrink(), false);
  assert.equal(model.expand(), section);
  assert.equal(model.depth, 1);
  // body 是邊界，不能再擴大。
  assert.equal(model.canExpand(), true);
  assert.equal(model.expand(), root);
  assert.equal(model.canExpand(), false);
  assert.equal(model.expand(), root);
  assert.equal(model.shrink(), section);
  assert.equal(model.shrink(), paragraph);
  assert.equal(model.canShrink(), false);
  assert.equal(model.shrink(), paragraph);
  // 重新點選會清空堆疊。
  model.expand();
  model.pick(paragraph);
  assert.equal(model.depth, 0);
  model.reset();
  assert.equal(model.current, null);
});
