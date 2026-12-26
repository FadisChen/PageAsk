import test from "node:test";
import assert from "node:assert/strict";
import { describeRepeatedReply, DuplicateReplyGuard, GuardedLiveSession, repeatsFromStart } from "../js/duplicate-reply.js";

const REPLY = "今天台北天氣晴朗，最高溫大約二十八度，出門記得多喝水。";
const OTHER = "這本書的第三章在談時間管理，重點是先做重要的事情。";
const audio = (id) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: id } }] } } });
const text = (value) => ({ serverContent: { outputTranscription: { text: value } } });
const user = (value) => ({ serverContent: { inputTranscription: { text: value } } });
const done = { serverContent: { turnComplete: true } };
const say = (value, size = 4, id = "AAAA") => {
  const messages = [];
  for (let index = 0; index < value.length; index += size) messages.push(audio(id), text(value.slice(index, index + size)));
  return messages;
};

function run(messages, options = {}) {
  const reports = [];
  const guard = new DuplicateReplyGuard({ onReport: (report) => reports.push(report), ...options });
  const steps = messages.map((message) => (typeof message === "function" ? (message(guard), []) : guard.process(message)));
  const output = steps.flat();
  return {
    reports, steps, output,
    text: output.map((item) => item.serverContent?.outputTranscription?.text || "").join(""),
    audio: output.filter((item) => item.serverContent?.modelTurn).map((item) => item.serverContent.modelTurn.parts[0].inlineData.data),
    turns: output.filter((item) => item.serverContent?.turnComplete).length,
  };
}

test("a second identical turn without user input is removed, audio included", () => {
  const result = run([user("天氣如何"), ...say(REPLY), done, ...say(REPLY, 5, "BBBB"), done]);
  assert.equal(result.text, REPLY);
  assert.ok(!result.audio.includes("BBBB"));
  assert.equal(result.turns, 2);
  assert.deepEqual(result.reports.map(({ kind, removed }) => ({ kind, removed })), [{ kind: "turn", removed: true }]);
});

test("a normal question and answer passes every message through unchanged and unheld", () => {
  const messages = [user("天氣如何"), ...say(REPLY), done, user("推薦一本書"), ...say(OTHER), done];
  const result = run(messages);
  assert.deepEqual(result.steps, messages.map((message) => [message]));
  assert.deepEqual(result.reports, []);
});

test("a reply that starts well after playback ended is never held, even if transcription is late", () => {
  let time = 0;
  const later = () => { time += 2000; };
  const second = [...say(REPLY), user("再說一次"), done];
  const result = run([...say(REPLY), done, later, ...second], { now: () => time });
  assert.deepEqual(result.steps.slice(-second.length), second.map((message) => [message]));
  assert.equal(result.reports[0].kind, "kept");
});

test("the window counts from the end of playback, not from when the audio arrived", () => {
  let time = 0;
  const later = () => { time += 4000; };
  const threeSeconds = "A".repeat(192000);
  const result = run([audio(threeSeconds), text(REPLY), done, later, ...say(REPLY), done], { now: () => time });
  assert.equal(result.text, REPLY);
});

test("a third copy is removed as well", () => {
  const result = run([...say(REPLY), done, ...say(REPLY), done, ...say(REPLY), done]);
  assert.equal(result.text, REPLY);
  assert.equal(result.reports.length, 2);
});

test("punctuation differences between turns still count as duplicates", () => {
  assert.equal(run([...say(REPLY), done, ...say("今天台北天气晴朗 最高溫大約二十八度，出門記得多喝水！"), done]).text, REPLY);
});

test("a single different character keeps the reply", () => {
  const changed = REPLY.replace("最高溫大約二十八度", "最高溫大約二十九度");
  assert.notEqual(changed, REPLY);
  assert.equal(run([...say(REPLY), done, ...say(changed), done]).text, REPLY + changed);
});

test("asking to hear it again keeps the repeated reply and only logs it", () => {
  const result = run([...say(REPLY), done, user("再說一次"), ...say(REPLY), done]);
  assert.equal(result.text, REPLY + REPLY);
  assert.deepEqual(result.reports.map(({ kind, removed }) => ({ kind, removed })), [{ kind: "kept", removed: false }]);
});

test("a typed request keeps the repeated reply, even when sent before the first reply ended", () => {
  const typed = (guard) => guard.noteSent({ clientContent: { turnComplete: true } });
  assert.equal(run([...say(REPLY), done, typed, ...say(REPLY), done]).text, REPLY + REPLY);
  assert.equal(run([...say(REPLY), typed, done, ...say(REPLY), done]).text, REPLY + REPLY);
});

test("user transcription arriving mid-repeat releases the held reply", () => {
  const second = say(REPLY);
  const result = run([...say(REPLY), done, ...second.slice(0, 6), user("再說一次"), ...second.slice(6), done]);
  assert.equal(result.text, REPLY + REPLY);
});

test("late user transcription during the first reply does not protect the duplicate", () => {
  const first = say(REPLY);
  const result = run([...first.slice(0, 4), user("天氣如何"), ...first.slice(4), done, ...say(REPLY), done]);
  assert.equal(result.text, REPLY);
});

test("a different follow-up is released in order as soon as it diverges", () => {
  const followUp = "今天台北還有一場燈會，晚上可以去看看喔。";
  const result = run([...say(REPLY), done, ...say(followUp), done]);
  assert.equal(result.text, REPLY + followUp);
  assert.equal(result.audio.length, say(REPLY).length / 2 + say(followUp).length / 2);
  assert.equal(result.reports[0].kind, "consecutive");
});

test("a repeat that continues with new content is kept whole", () => {
  const longer = `${REPLY}另外明天下午可能會下雨，記得帶傘出門。`;
  assert.equal(run([...say(REPLY), done, ...say(longer), done]).text, REPLY + longer);
});

test("the same reply twice within one turn keeps only the first copy", () => {
  for (const size of [3, 4, 7, 11]) {
    const result = run([...say(REPLY + REPLY, size), done]);
    // 切塊落在開頭三字中間時，最多漏出兩個字。
    assert.ok(result.text.startsWith(REPLY) && result.text.length <= REPLY.length + 2, `${size}: ${result.text}`);
    assert.equal(result.reports[0].kind, "within-turn");
  }
});

test("a refrain that returns to its opening line is not removed", () => {
  const song = "一閃一閃亮晶晶，滿天都是小星星，掛在天空放光明，好像許多小眼睛，一閃一閃亮晶晶，滿天都是小星星。";
  const result = run([...say(song), done]);
  assert.equal(result.text, song);
  assert.deepEqual(result.reports, []);
});

test("a short reply repeated as a turn of its own is removed", () => {
  assert.equal(run([...say("好的，沒問題。"), done, ...say("好的，沒問題。"), done]).text, "好的，沒問題。");
});

test("very short replies and short phrases repeated within a turn are kept", () => {
  assert.equal(run([...say("好的。"), done, ...say("好的。"), done]).text, "好的。好的。");
  assert.equal(run([...say("好的，沒問題。好的，沒問題。"), done]).text, "好的，沒問題。好的，沒問題。");
});

test("a tool-only turn in between is recorded and does not hide the duplicate", () => {
  const tool = (guard) => guard.noteSent({ toolResponse: { functionResponses: [{ name: "set_avatar_emotion" }] } });
  const result = run([...say(REPLY), done, tool, done, ...say(REPLY), done]);
  assert.equal(result.text, REPLY);
  assert.deepEqual(result.reports[0].tools, ["set_avatar_emotion"]);
});

test("audio without transcription is held only briefly", () => {
  let time = 0;
  const wait = () => { time += 1600; };
  const result = run([...say(REPLY), done, audio("BBBB"), wait, audio("CCCC"), audio("DDDD"), done], { now: () => time });
  assert.deepEqual(result.audio.slice(-3), ["BBBB", "CCCC", "DDDD"]);
});

test("interruption and reconnection clear the comparison state", () => {
  for (const boundary of [{ serverContent: { interrupted: true } }, { setupComplete: {} }]) {
    const result = run([...say(REPLY), done, boundary, ...say(REPLY), done]);
    assert.equal(result.text, REPLY + REPLY);
  }
});

test("tool calls pass through while a reply is held", () => {
  const call = { toolCall: { functionCalls: [{ id: "1", name: "find_place" }] } };
  assert.ok(run([...say(REPLY), done, ...say(REPLY).slice(0, 4), call]).output.includes(call));
});

test("the report says whether the audio data was identical too", () => {
  const same = run([...say(REPLY, 4), done, ...say(REPLY, 4), done]).reports[0];
  assert.equal(same.sameAudio, true);
  assert.match(describeRepeatedReply(same).detail, /語音資料完全相同/);
  assert.equal(run([...say(REPLY, 4), done, ...say(REPLY, 4, "BBBB"), done]).reports[0].sameAudio, false);
  assert.equal(run([...say(REPLY + REPLY), done]).reports[0].sameAudio, null);
});

test("repeatsFromStart rejects unrelated text", () => {
  assert.equal(repeatsFromStart(OTHER, REPLY), false);
  assert.equal(repeatsFromStart(REPLY, REPLY), true);
});

test("GuardedLiveSession removes the duplicate from audio, transcript and log content", async () => {
  const played = [], transcripts = [], logs = [], reports = [];
  const session = new GuardedLiveSession({ apiKey: "test", systemInstruction: "測試" }, {
    onAudio: (bytes) => played.push(bytes),
    onModelTranscript: (value) => transcripts.push(value),
    onLog: (event, detail) => logs.push([event, detail]),
    onRepeatedReply: (report) => reports.push(report),
  });
  for (const message of [...say(REPLY), done]) session.handleMessage(message);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const playedOnce = played.length, transcriptsOnce = transcripts.length;
  for (const message of [...say(REPLY), done]) session.handleMessage(message);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(played.length, playedOnce);
  assert.equal(transcripts.length, transcriptsOnce);
  assert.match(describeRepeatedReply(reports[0]).detail, /相似度 100%.*沒有輸入或工具.*已移除/);
  assert.ok(!JSON.stringify(logs).includes("台北"));
});

test("a line said three times or more in one turn is kept whole", () => {
  for (const times of [3, 4, 5]) {
    const chant = "恭喜發財，萬事如意，身體健康！".repeat(times);
    assert.equal(run([...say(chant), done]).text, chant);
  }
});

test("parallel sentences that differ by one character are never removed", () => {
  const lines = "恭喜工程部的王小明獲得現金紅包五千元！恭喜工程部的王小華獲得現金紅包五千元！";
  for (const size of [2, 4, 9, 20, 40]) assert.equal(run([...say(lines, size), done]).text, lines);
});

test("an ending that resembles the opening is released at generationComplete", () => {
  const generated = { serverContent: { generationComplete: true } };
  const result = run([...say(`${REPLY}${OTHER}今天台北`), generated, done]);
  assert.deepEqual(result.steps.at(-1), [done]);
  assert.equal(result.text, `${REPLY}${OTHER}今天台北`);
});
