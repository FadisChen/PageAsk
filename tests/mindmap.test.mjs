import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMindmapDeclaration,
  generateMindmap,
  parseMindmapResponse,
} from "../js/mindmap.js";
import { layoutMindmap, validateNodes } from "../js/mindmap-layout.js";
import { createMemoryBackend } from "../js/platform/storage-backends.js";
import { loadMindmap, saveMindmap, setStorageBackend } from "../js/storage.js";

const measure = (text) => [...text].length * 12;
const node = (id, parentId, label = id) => ({ id, parentId, label });

test("validateNodes renames ids and rejects broken trees", () => {
  assert.deepEqual(validateNodes([node("a", "", " 根 \n節點 "), node("b", "a")]), [
    { id: "n0", parentId: "", label: "根 節點" },
    { id: "n1", parentId: "n0", label: "b" },
  ]);
  for (const nodes of [[], [node("a", "x")], [node("a", ""), node("a", "")], [node("a", "b"), node("b", "a")], [node("a", "", " ")]]) {
    assert.throws(() => validateNodes(nodes), /格式錯誤/);
  }
});

test("parseMindmapResponse accepts fenced JSON and rejects other text", () => {
  const result = parseMindmapResponse('```json\n{"title":"","summary":"摘要","nodes":[{"id":"1","parentId":"","label":"根"}]}\n```');
  assert.equal(result.title, "摘要");
  assert.equal(result.nodes.length, 1);
  assert.throws(() => parseMindmapResponse("抱歉"), /JSON/);
});

test("generateMindmap sends the content as data and surfaces HTTP errors", async () => {
  let request;
  const answer = JSON.stringify({ title: "題", summary: "要", nodes: [node("1", "", "根")] });
  const result = await generateMindmap({
    apiKey: "k", model: "m", text: "a </context> b",
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body) };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: answer }] } }] }) };
    },
  });
  assert.equal(result.title, "題");
  assert.match(request.url, /models\/m:generateContent$/);
  assert.equal(request.body.contents[0].parts[0].text.match(/<\/context>/g).length, 1);
  await assert.rejects(generateMindmap({
    apiKey: "k", text: "內容",
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }),
  }), /HTTP 429/);
});

test("layout keeps every node apart, including tall parents and forests", () => {
  const nodes = validateNodes([
    node("r", "", "很長的根節點".repeat(8)), node("a", "r"),
    node("b", ""), node("c", "b"), node("d", "b", "很長的子節點".repeat(8)), node("e", "c"),
  ]);
  const { boxes, edges, width, height } = layoutMindmap(nodes, measure);
  assert.equal(boxes.length, nodes.length);
  assert.equal(edges.length, 4);
  for (const [index, a] of boxes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, a.label);
    for (const b of boxes.slice(index + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} overlaps ${b.id}`);
    }
  }
});

test("companion mode only offers the conversation scope", () => {
  assert.deepEqual(buildMindmapDeclaration().parameters.properties.scope.enum, ["source", "conversation"]);
  assert.deepEqual(buildMindmapDeclaration({ companion: true }).parameters.properties.scope.enum, ["conversation"]);
});

test("only a valid mind map is stored and loaded", async () => {
  setStorageBackend(createMemoryBackend());
  assert.equal(await loadMindmap(), null);
  await saveMindmap({ title: "舊圖", summary: "", nodes: [node("1", "", "根")] });
  assert.equal(await saveMindmap({ title: "壞圖", nodes: [] }), null);
  assert.equal((await loadMindmap()).title, "舊圖");
});
