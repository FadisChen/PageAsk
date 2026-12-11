import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  applyFormFields,
  collectFormFields,
  describeFillPreview,
  FORM_TOOL_DECLARATIONS,
  FORM_TOOL_NAMES,
  isFormTool,
  MAX_FILL_FIELDS,
  normalizeFillArgs,
  summarizeFormToolEvent,
} from "../js/form-tools.js";

test("fill arguments are validated before touching the page", () => {
  assert.match(normalizeFillArgs({}).error, /至少一個欄位/);
  assert.match(normalizeFillArgs({ fields: [{ ref: "#email", value: "x" }] }).error, /格式不正確/);
  assert.match(normalizeFillArgs({ fields: [{ ref: "f1", value: "a" }, { ref: "F1", value: "b" }] }).error, /重複/);
  assert.match(normalizeFillArgs({ fields: Array.from({ length: MAX_FILL_FIELDS + 1 }, (_, i) => ({ ref: `f${i}`, value: "" })) }).error, /最多/);
  assert.match(normalizeFillArgs({ fields: [{ ref: "f1", value: "x".repeat(5001) }] }).error, /過長/);
  assert.deepEqual(normalizeFillArgs({ fields: [{ ref: " F2 ", value: true }, { ref: "f3", value: 12 }, { ref: "f4" }] }).fields, [
    { ref: "f2", value: "true" },
    { ref: "f3", value: "12" },
    { ref: "f4", value: "" },
  ]);
});

test("confirmation preview lists each field with its new value and never promises submission", () => {
  const text = describeFillPreview({
    results: [
      { ref: "f1", label: "電子郵件", ok: true, kind: "text", value: "a@example.com" },
      { ref: "f2", label: "同意", ok: true, kind: "checkbox", value: "true" },
      { ref: "f3", label: "尺寸", ok: true, kind: "select", value: "l", display: "大" },
      { ref: "f4", label: "密碼", ok: false, error: "敏感欄位不能由 PageAsk 填寫" },
      { ref: "f5", label: "", ok: true, kind: "text", value: "" },
    ],
  }, { title: "報名表", url: "https://example.com/form" });
  assert.equal(text, [
    "分頁：報名表",
    "網址：https://example.com/form",
    "電子郵件：a@example.com",
    "同意：勾選",
    "尺寸：大",
    "✕ 密碼：敏感欄位不能由 PageAsk 填寫",
    "f5：（清空）",
    "不會送出表單。",
  ].join("\n"));
});

test("form tool feed summaries", () => {
  assert.equal(summarizeFormToolEvent({ name: FORM_TOOL_NAMES.INSPECT, result: { field_count: 3 } }), "找到 3 個欄位");
  assert.equal(summarizeFormToolEvent({ name: FORM_TOOL_NAMES.FILL, result: { results: [{ ok: true }, { ok: false }] } }), "已填寫 1 個欄位，1 個失敗");
  assert.equal(summarizeFormToolEvent({ name: FORM_TOOL_NAMES.FILL, result: { result: "使用者拒絕" } }), "使用者拒絕");
  assert.equal(summarizeFormToolEvent({ name: FORM_TOOL_NAMES.FILL, error: "權限不足" }), "權限不足");
  assert.ok(isFormTool("fill_form_fields") && !isFormTool("close_tab"));
  assert.deepEqual(FORM_TOOL_DECLARATIONS.map((tool) => tool.name), ["inspect_form_fields", "fill_form_fields"]);
});

test("injected form functions are self-contained and the side panel confirms before filling", async () => {
  for (const fn of [collectFormFields, applyFormFields]) {
    assert.equal(typeof new Function(`return (${fn});`)(), "function");
  }
  const background = await readFile(new URL("../background.js", import.meta.url), "utf8");
  assert.match(background, /MESSAGE_TYPES\.EXECUTE_FORM_TOOL,\n\]\);/, "form tools are extension-page only");
  assert.match(background, /chrome\.permissions\.contains\(\{ origins: \[origin\] \}\)/);
  assert.match(background, /expectedUrl !== tab\.url/);
  const panel = await readFile(new URL("../sidepanel.js", import.meta.url), "utf8");
  const fill = panel.slice(panel.indexOf("async function runFillFormFields"), panel.indexOf("async function runBrowserTool"));
  assert.ok(fill.indexOf("dryRun: true") < fill.indexOf("waitForConfirmation") && fill.indexOf("waitForConfirmation") < fill.indexOf("expectedUrl"));
  assert.match(panel, /state\.browserToolsGranted \? \[\.\.\.BROWSER_TOOL_DECLARATIONS, \.\.\.FORM_TOOL_DECLARATIONS\]/);
});
