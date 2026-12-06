import test from "node:test";
import assert from "node:assert/strict";

import {
  AUXILIARY_MODEL,
  DEFAULT_COMPANION_SYSTEM_PROMPT,
  DEFAULT_LIVE_MODEL,
  LEGACY_COMPANION_SYSTEM_PROMPT,
  LIVE_MODEL_OPTIONS,
} from "../js/constants.js";
import {
  cleanModelId,
  cleanHistory,
  cleanHistoryEntry,
  cleanMemories,
  cleanSettings,
  createMemory,
  estimateStorageBytes,
  estimateTokens,
  updateMemory,
} from "../js/storage.js";

test("legacy settings receive companion defaults without losing existing values", () => {
  const settings = cleanSettings({ apiKey: " key ", voiceName: "Aoede" });
  assert.equal(settings.apiKey, "key");
  assert.equal(settings.tavilyApiKey, "");
  assert.equal(cleanSettings({ tavilyApiKey: " tvly-key " }).tavilyApiKey, "tvly-key");
  assert.equal(settings.mapsApiKey, "");
  assert.equal(settings.mapsUseLocation, false);
  assert.equal(settings.showCaption, true);
  assert.equal(cleanSettings({ showCaption: false }).showCaption, false);
  assert.equal(cleanSettings({ mapsApiKey: " AIza-key ", mapsUseLocation: true }).mapsApiKey, "AIza-key");
  assert.equal(cleanSettings({ mapsUseLocation: true }).mapsUseLocation, true);
  assert.equal(cleanSettings({ mapsUseLocation: "yes" }).mapsUseLocation, false);
  assert.equal(settings.liveModel, DEFAULT_LIVE_MODEL);
  assert.equal(settings.voiceName, "Aoede");
  assert.equal(settings.conversationMode, "reading");
  assert.equal(settings.avatarMode, "vrm");
  assert.equal(settings.companionSystemPrompt, DEFAULT_COMPANION_SYSTEM_PROMPT);
  assert.equal(settings.companionMemoryEnabled, true);
  assert.equal(settings.companionMemoryBudgetTokens, 3000);
});

test("the untouched legacy companion prompt upgrades to the Luna default but custom prompts are kept", () => {
  assert.equal(
    cleanSettings({ companionSystemPrompt: LEGACY_COMPANION_SYSTEM_PROMPT }).companionSystemPrompt,
    DEFAULT_COMPANION_SYSTEM_PROMPT,
  );
  assert.equal(cleanSettings({ companionSystemPrompt: "自訂人設" }).companionSystemPrompt, "自訂人設");
  assert.match(DEFAULT_COMPANION_SYSTEM_PROMPT, /Luna/);
  assert.match(DEFAULT_COMPANION_SYSTEM_PROMPT, /不要主動說出或暗示自己是 AI/);
});

test("only Gemini 4 Live is preserved and older or unknown values fall back to it", () => {
  assert.equal(cleanSettings({ liveModel: LIVE_MODEL_OPTIONS[0].id }).liveModel, LIVE_MODEL_OPTIONS[0].id);
  assert.equal(cleanSettings({ liveModel: "unknown-live-model" }).liveModel, DEFAULT_LIVE_MODEL);
  assert.equal(cleanSettings({ liveModel: "gemini-3.8-live" }).liveModel, "gemini-4-live");
  assert.equal(cleanSettings({}).proactiveVideo, false);
  assert.equal(cleanSettings({ proactiveVideo: "true" }).proactiveVideo, false);
  assert.equal(cleanSettings({ proactiveVideo: true }).proactiveVideo, true);
  assert.equal(cleanSettings({}).textOnly, false);
  assert.equal(cleanSettings({ textOnly: "true" }).textOnly, false);
  assert.equal(cleanSettings({ textOnly: true }).textOnly, true);
  assert.equal("liveThinkingLevel" in cleanSettings({ liveThinkingLevel: "HIGH" }), false);
});

test("companion settings are validated and bounded", () => {
  const settings = cleanSettings({
    conversationMode: "unknown",
    companionSystemPrompt: "   ",
    companionMemoryEnabled: false,
    companionMemoryBudgetTokens: 999999,
  });
  assert.equal(settings.conversationMode, "reading");
  assert.equal(settings.companionSystemPrompt, DEFAULT_COMPANION_SYSTEM_PROMPT);
  assert.equal(settings.companionMemoryEnabled, false);
  assert.equal(settings.companionMemoryBudgetTokens, 12000);
});

test("avatar mode accepts true-man and falls back to VRM for unknown values", () => {
  assert.equal(cleanSettings({ avatarMode: "true-man" }).avatarMode, "true-man");
  assert.equal(cleanSettings({ avatarMode: "unknown" }).avatarMode, "vrm");
});

test("memories clean, create, and update with stable identity", () => {
  const memory = createMemory("  使用者喜歡爬山  ", true);
  assert.equal(memory.content, "使用者喜歡爬山");
  assert.equal(memory.locked, true);
  assert.equal(memory.userConfirmed, true);
  assert.ok(memory.lastConfirmedAt);

  const updated = updateMemory(memory, "使用者喜歡週末爬山", false);
  assert.equal(updated.id, memory.id);
  assert.equal(updated.createdAt, memory.createdAt);
  assert.equal(updated.content, "使用者喜歡週末爬山");
  assert.equal(updated.locked, false);
  assert.equal(updated.userConfirmed, true);
  assert.ok(updated.updatedAt >= memory.updatedAt);
  assert.ok(updated.lastConfirmedAt >= memory.lastConfirmedAt);

  assert.deepEqual(cleanMemories([null, { content: " " }, updated]), [updated]);
});

test("legacy memories receive confirmation metadata without changing identity", () => {
  const legacy = cleanMemories([{
    id: "legacy",
    content: "使用者喜歡爬山",
    locked: true,
    createdAt: 100,
    updatedAt: 200,
  }])[0];

  assert.equal(legacy.id, "legacy");
  assert.equal(legacy.userConfirmed, true);
  assert.equal(legacy.lastConfirmedAt, 200);
});

test("token estimation weighs CJK characters directly", () => {
  assert.equal(estimateTokens("中文"), 2);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("中文abcd"), 3);
});

test("history entries are cleaned, trimmed, and defaulted", () => {
  const entry = cleanHistoryEntry({
    mode: "companion",
    transcript: [{ role: "user", text: " 你好 " }, { role: "model", text: "" }, { role: "model", text: "我在" }],
  });
  assert.equal(entry.mode, "companion");
  assert.deepEqual(entry.transcript, [{ role: "user", text: "你好" }, { role: "model", text: "我在" }]);
  assert.equal(entry.pinned, false);
  assert.equal(entry.truncated, false);
  assert.ok(entry.id);
});

test("cleanHistoryEntry truncates transcripts longer than the per-entry character cap", () => {
  const entry = cleanHistoryEntry({ mode: "reading", transcript: [{ role: "user", text: "字".repeat(50000) }] });
  assert.equal(entry.truncated, true);
  assert.equal(entry.originalChars, 50000);
  assert.ok(entry.transcript[0].text.length <= 40000);
});

test("cleanHistory drops entries without any transcript content", () => {
  const cleaned = cleanHistory([null, { transcript: [] }, { transcript: [{ role: "user", text: "hi" }] }]);
  assert.equal(cleaned.length, 1);
});

test("estimateStorageBytes counts UTF-8 bytes, not UTF-16 code units", () => {
  const value = "中文字元";
  const naiveLength = JSON.stringify(value).length;
  assert.ok(estimateStorageBytes(value) > naiveLength);
});

test("auxiliary model setting defaults, normalizes and rejects malformed ids", () => {
  assert.equal(cleanSettings({}).auxiliaryModel, AUXILIARY_MODEL);
  assert.equal(cleanSettings({ auxiliaryModel: " models/gemini-custom-1 " }).auxiliaryModel, "gemini-custom-1");
  assert.equal(cleanSettings({ auxiliaryModel: "bad/../model" }).auxiliaryModel, AUXILIARY_MODEL);
  assert.equal(cleanModelId("bad id", null), null);
});
