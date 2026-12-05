import test from "node:test";
import assert from "node:assert/strict";
import { fetchUrlSource, parseUrlSourceResponse, URL_SOURCE_UNREADABLE } from "../ipad/url-source.js";
import { AUXILIARY_MODEL } from "../js/constants.js";

const reply = (text, extra = {}) => ({ candidates: [{ content: { parts: [{ text }] }, ...extra }] });
const okResponse = (data) => ({ ok: true, status: 200, json: async () => data });

test("parse: first line is the title, the rest is the text", () => {
  assert.deepEqual(parseUrlSourceResponse(reply("# 文章標題\n\n第一段。\n\n第二段。")), {
    title: "文章標題",
    text: "第一段。\n\n第二段。",
  });
  assert.equal(parseUrlSourceResponse(reply("### Title ###\nbody")).title, "Title");
  assert.equal(parseUrlSourceResponse(reply("**Bold**\nbody")).title, "Bold");
});

test("parse: thought parts are ignored and text parts are joined", () => {
  const data = { candidates: [{ content: { parts: [{ text: "思考", thought: true }, { text: "標題\n正" }, { text: "文" }] } }] };
  assert.deepEqual(parseUrlSourceResponse(data), { title: "標題", text: "正文" });
});

test("parse: empty answers, title-only answers and failed retrievals are errors", () => {
  for (const data of [{}, { candidates: [] }, reply("   "), reply("只有標題"), { candidates: [{ content: { parts: [{ text: "x", thought: true }] } }] }]) {
    assert.throws(() => parseUrlSourceResponse(data), { message: URL_SOURCE_UNREADABLE });
  }
  const failed = reply("標題\n看起來像正文", { urlContextMetadata: { urlMetadata: [{ urlRetrievalStatus: "URL_RETRIEVAL_STATUS_ERROR" }] } });
  assert.throws(() => parseUrlSourceResponse(failed), { message: URL_SOURCE_UNREADABLE });
  const succeeded = reply("標題\n正文", { urlContextMetadata: { urlMetadata: [{ urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" }] } });
  assert.equal(parseUrlSourceResponse(succeeded).text, "正文");
});

test("fetch: sends url_context with the key and model and returns a web-page source", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return okResponse(reply("標題\n正文內容")); };
  const signal = new AbortController().signal;
  const result = await fetchUrlSource("https://example.com/a", { apiKey: "KEY123", model: "my-model", fetchImpl, signal });
  assert.deepEqual(result, { kind: "web-page", title: "標題", url: "https://example.com/a", text: "正文內容" });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.match(url, /\/models\/my-model:generateContent$/);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["x-goog-api-key"], "KEY123");
  assert.equal(init.signal, signal);
  const body = JSON.parse(init.body);
  assert.deepEqual(body.tools, [{ url_context: {} }]);
  assert.match(body.contents[0].parts[0].text, /https:\/\/example\.com\/a/);
});

test("fetch: defaults to the auxiliary model", async () => {
  let requested;
  await fetchUrlSource("https://example.com", { apiKey: "k", fetchImpl: async (url) => { requested = url; return okResponse(reply("t\nbody")); } });
  assert.ok(requested.includes(`/models/${AUXILIARY_MODEL}:generateContent`));
});

test("fetch: HTTP errors carry the status and API message", async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, statusText: "Forbidden", json: async () => ({ error: { message: "PERMISSION_DENIED" } }) });
  await assert.rejects(fetchUrlSource("https://example.com", { apiKey: "k", fetchImpl }), /HTTP 403.*PERMISSION_DENIED/);
});

test("fetch: empty answers and missing key are errors", async () => {
  await assert.rejects(fetchUrlSource("https://example.com", { apiKey: "k", fetchImpl: async () => okResponse({ candidates: [] }) }), { message: URL_SOURCE_UNREADABLE });
  await assert.rejects(fetchUrlSource("https://example.com", { apiKey: "", fetchImpl: async () => okResponse({}) }), /API key/);
});

test("fetch: network TypeError becomes a readable message and aborts pass through", async () => {
  await assert.rejects(fetchUrlSource("https://example.com", { apiKey: "k", fetchImpl: async () => { throw new TypeError("Load failed"); } }), /無法連線到 Google/);
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  await assert.rejects(fetchUrlSource("https://example.com", { apiKey: "k", fetchImpl: async () => { throw abort; } }), (error) => error === abort);
});
