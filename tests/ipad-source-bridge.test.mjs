import test from "node:test";
import assert from "node:assert/strict";
import { parseClipboardSource } from "../ipad/source-bridge.js";

const payload = (source, extra = {}) => JSON.stringify({ type: "pageask-source", version: 1, source, ...extra });

test("pageask-source JSON becomes a source input for every supported kind", () => {
  for (const kind of ["web-page", "web-selection", "web-block"]) {
    const result = parseClipboardSource(payload({ kind, title: "標題", url: "https://example.com/a", text: "內文" }));
    assert.deepEqual(result, {
      type: "source",
      input: { kind, title: "標題", url: "https://example.com/a", text: "內文" },
    });
  }
});

test("surrounding whitespace around the JSON is tolerated", () => {
  const result = parseClipboardSource(`\n  ${payload({ kind: "web-page", text: "x" })}  \n`);
  assert.equal(result.type, "source");
  assert.equal(result.input.title, "");
});

test("a single http(s) URL is returned as a url result", () => {
  assert.deepEqual(parseClipboardSource("  https://example.com/path?q=1 \n"), { type: "url", url: "https://example.com/path?q=1" });
  assert.equal(parseClipboardSource("http://example.com").type, "url");
});

test("non-http URLs and text containing a URL are plain text", () => {
  assert.equal(parseClipboardSource("ftp://example.com/file").type, "text");
  assert.equal(parseClipboardSource("javascript:alert(1)").type, "text");
  assert.equal(parseClipboardSource("看這個 https://example.com").type, "text");
  assert.equal(parseClipboardSource("https://a.example.com https://b.example.com").type, "text");
});

test("other text becomes a web-selection input", () => {
  assert.deepEqual(parseClipboardSource("一段文字\n第二行"), {
    type: "text",
    input: { kind: "web-selection", title: "貼上的文字", text: "一段文字\n第二行" },
  });
});

test("empty and non-string input is empty", () => {
  for (const value of ["", "  \n\t ", null, undefined, 12]) {
    assert.deepEqual(parseClipboardSource(value), { type: "empty" });
  }
});

test("wrong version, wrong type, unknown kind or invalid JSON fall back to text", () => {
  const cases = [
    payload({ kind: "web-page", text: "x" }, { version: 2 }),
    JSON.stringify({ type: "other", version: 1, source: { kind: "web-page", text: "x" } }),
    payload({ kind: "file", text: "x" }),
    payload({ kind: "mystery", text: "x" }),
    payload({ kind: "web-page" }),
    '{"type":"pageask-source",',
    "[1,2]",
    "null",
  ];
  for (const text of cases) {
    const result = parseClipboardSource(text);
    assert.equal(result.type, "text", text);
    assert.equal(result.input.text, text);
  }
});
