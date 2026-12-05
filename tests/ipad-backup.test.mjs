import test from "node:test";
import assert from "node:assert/strict";
import { backupFilename, createBackup, downloadBackup, mergeImportedSettings, parseBackup } from "../ipad/backup.js";
import { cleanSettings, createMemory } from "../js/storage.js";

const settings = { ...cleanSettings({ apiKey: "AIzaREAL", tavilyApiKey: "tvly-1", mapsApiKey: "AIzaMAP", voiceName: "Puck" }), ipad: { keepAwake: false } };
const memories = [createMemory("喜歡貓", true)];
const history = [{
  id: "h1", mode: "reading", sourceTitles: ["對談來源"], startedAt: 1, endedAt: 2, pinned: true, transcript: [{ role: "user", text: "你好" }],
}];
const NOW = new Date("2026-01-02T03:04:05Z");

test("backup without keys blanks all three API keys but keeps everything else", () => {
  const backup = createBackup({ settings, memories, history }, { includeKeys: false, now: NOW });
  assert.equal(backup.type, "pageask-backup");
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, "2026-01-02T03:04:05.000Z");
  assert.deepEqual([backup.settings.apiKey, backup.settings.tavilyApiKey, backup.settings.mapsApiKey], ["", "", ""]);
  assert.equal(backup.settings.voiceName, "Puck");
  assert.equal(backup.settings.ipad.keepAwake, false);
  assert.equal(backup.memories.length, 1);
  assert.equal(JSON.stringify(backup).includes("AIzaREAL"), false);
  // 原物件不能被改動
  assert.equal(settings.apiKey, "AIzaREAL");
});

test("backup with keys keeps them", () => {
  const backup = createBackup({ settings, memories, history }, { includeKeys: true, now: NOW });
  assert.equal(backup.settings.apiKey, "AIzaREAL");
  assert.equal(backup.settings.mapsApiKey, "AIzaMAP");
  assert.equal(backup.includesKeys, true);
});

test("parse round-trips and cleans content", () => {
  const text = JSON.stringify(createBackup({ settings, memories, history }, { includeKeys: true, now: NOW }));
  const parsed = parseBackup(text);
  assert.equal(parsed.settings.apiKey, "AIzaREAL");
  assert.equal(parsed.settings.ipad.keepAwake, false);
  assert.equal(parsed.settings.avatarMode, "true-man");
  assert.equal(parsed.memories[0].content, "喜歡貓");
  assert.equal(parsed.history.length, 1);
  assert.equal(parsed.history[0].id, "h1");
  assert.equal(parsed.history[0].pinned, true);
  assert.deepEqual(parsed.history[0].sourceTitles, ["對談來源"]);
});

test("parse cleans out-of-range values and junk entries", () => {
  const parsed = parseBackup(JSON.stringify({
    type: "pageask-backup", version: 1,
    settings: { voiceName: "Nope", companionMemoryBudgetTokens: 99999999, ipad: { keepAwake: "x" } },
    memories: [null, 5, { content: "" }],
    history: "not an array",
  }));
  assert.equal(parsed.settings.voiceName, "Kore");
  assert.ok(parsed.settings.companionMemoryBudgetTokens <= 12000);
  assert.deepEqual(parsed.memories, []);
  assert.deepEqual(parsed.history, []);
});

test("parse rejects invalid files", () => {
  assert.throws(() => parseBackup("{not json"), /JSON/);
  assert.throws(() => parseBackup(JSON.stringify({ type: "other", version: 1, settings: {} })), /不是 PageAsk 備份檔/);
  assert.throws(() => parseBackup("[]"), /不是 PageAsk 備份檔/);
  assert.throws(() => parseBackup(JSON.stringify({ type: "pageask-backup", version: 2, settings: {} })), /版本/);
  assert.throws(() => parseBackup(JSON.stringify({ type: "pageask-backup", version: 1 })), /設定/);
  assert.throws(() => parseBackup(""), /JSON/);
});

test("importing never overwrites an existing key with an empty one", () => {
  const imported = parseBackup(JSON.stringify(createBackup({ settings, memories, history }, { includeKeys: false })));
  const merged = mergeImportedSettings({ apiKey: "CURRENT", tavilyApiKey: "", mapsApiKey: "CURMAP" }, imported.settings);
  assert.equal(merged.apiKey, "CURRENT");
  assert.equal(merged.mapsApiKey, "CURMAP");
  assert.equal(merged.tavilyApiKey, "");
  assert.equal(merged.voiceName, "Puck");
  // 備份有 key 時以備份為準
  const withKeys = mergeImportedSettings({ apiKey: "CURRENT" }, { ...imported.settings, apiKey: "BACKUP" });
  assert.equal(withKeys.apiKey, "BACKUP");
});

test("filename is timestamped and marks key exports", () => {
  assert.equal(backupFilename(NOW), "pageask-backup-20260102-030405.json");
  assert.equal(backupFilename(NOW, { includeKeys: true }), "pageask-backup-20260102-030405-with-keys.json");
});

test("download shares a file when canShare allows it", async () => {
  const calls = [];
  const nav = { canShare: (data) => data.files.length === 1, share: async (data) => { calls.push(data); } };
  const result = await downloadBackup({ a: 1 }, "x.json", { nav });
  assert.equal(result, "shared");
  assert.equal(calls[0].files[0].name, "x.json");
  assert.equal(await calls[0].files[0].text(), JSON.stringify({ a: 1 }, null, 2));
});

test("share cancel is reported; missing canShare falls back to an anchor download", async () => {
  const abort = Object.assign(new Error("x"), { name: "AbortError" });
  assert.equal(await downloadBackup({}, "x.json", { nav: { canShare: () => true, share: async () => { throw abort; } } }), "cancelled");

  const clicked = [];
  const doc = {
    body: { appendChild() {} },
    createElement: () => ({ click() { clicked.push(this.download); }, remove() {} }),
  };
  assert.equal(await downloadBackup({}, "y.json", { nav: {}, doc }), "downloaded");
  assert.deepEqual(clicked, ["y.json"]);
  assert.equal(await downloadBackup({}, "z.json", { nav: { canShare: () => false, share: async () => {} }, doc }), "downloaded");
});
