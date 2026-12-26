import { LiveSession } from "./gemini.js";
import { toTraditionalChinese } from "./traditional-chinese.js";

// Gemini Live 偶爾會把同一段回覆講兩次，第二次的內容與第一次相同。
// 這裡要求逐字稿去掉標點後一字不差，才算重複。
const MIN_TURN_CHARS = 4; // 多講一個回合：去掉標點後，短於此長度的不判定為重複
const MIN_WITHIN_CHARS = 12; // 同一回合內：短句常會自然重複，門檻較高
const HEAD_CHARS = 3; // 同一回合內，開頭幾個字再次出現時開始懷疑
const MIN_COVERAGE = 0.8; // 第二段至少要講到第一段的八成，避免誤刪結尾重提開頭的內容
const REPEAT_WINDOW_MS = 1500; // 上一段播完超過這個時間才開口的，可能是使用者要求再說一次，不處理
const PCM_BYTES_PER_MS = 48; // 24 kHz、16-bit、單聲道
const MAX_WAIT_FOR_TEXT_MS = 1500; // 有語音但一直沒有逐字稿時，不再暫扣

const characterCache = new Map();
function normalizeCharacter(character) {
  let value = characterCache.get(character);
  if (value === undefined) {
    value = /[\p{L}\p{N}]/u.test(character) ? toTraditionalChinese(character).toLowerCase() : "";
    characterCache.set(character, value);
  }
  return value;
}

// 回傳去標點的文字，以及每個字在原文中的位置。
function normalize(raw) {
  let text = "";
  const offsets = [];
  let offset = 0;
  for (const character of raw) {
    const value = normalizeCharacter(character);
    text += value;
    for (let index = 0; index < value.length; index += 1) offsets.push(offset);
    offset += character.length;
  }
  return { text, offsets };
}

// candidate 是否從 reference 的開頭逐字重複；reference 視為可循環，才能處理講了三次的情況。
export function repeatsFromStart(candidate, reference) {
  if (!candidate) return true;
  if (!reference) return false;
  return reference.repeat(Math.ceil(candidate.length / reference.length) + 1).startsWith(candidate);
}

// 0–1：兩段文字共用的相鄰字組比例，只供紀錄判讀，不用來決定是否移除。
export function textSimilarity(left, right) {
  const pairs = (text) => {
    const counts = new Map();
    for (let index = 0; index < text.length - 1; index += 1) {
      const pair = text.slice(index, index + 2);
      counts.set(pair, (counts.get(pair) || 0) + 1);
    }
    return counts;
  };
  const total = Math.max(0, left.length - 1) + Math.max(0, right.length - 1);
  if (!total) return left === right ? 1 : 0;
  const rightPairs = pairs(right);
  let shared = 0;
  for (const [pair, count] of pairs(left)) shared += Math.min(count, rightPairs.get(pair) || 0);
  return (2 * shared) / total;
}

// 累計一回合收到的語音內容（FNV-1a），只供紀錄判讀第二次的語音資料是否也完全相同。
function digestAudio(digest, base64) {
  const binary = atob(base64);
  let { hash } = digest;
  for (let index = 0; index < binary.length; index += 1) hash = Math.imul(hash ^ binary.charCodeAt(index), 16777619);
  return { hash, bytes: digest.bytes + binary.length };
}

export class DuplicateReplyGuard {
  constructor({ onReport, now = Date.now } = {}) {
    this.onReport = onReport;
    this.now = now;
    this.reset();
  }

  reset() {
    this.previous = "";
    this.previousAudio = null;
    this.playbackEndsAt = 0; // 估計已放行的語音何時播完
    this.startTurn();
  }

  startTurn() {
    this.text = "";
    this.raw = "";
    this.audio = { hash: 2166136261, bytes: 0 };
    this.hasOutput = false;
    this.closeToPrevious = false; // 是否緊接著上一段開口
    this.userInput = false; // 上一段回覆結束後，使用者是否說過話或打過字
    this.tools = []; // 上一段回覆結束後，回覆過哪些工具
    this.held = [];
    this.heldSince = 0;
    this.gaveUp = false;
  }

  noteSent(message) {
    // 要求回覆的文字送出後，再講一次相同內容是回答，不是重複；舊回合的結束也不能讓比對恢復。
    if (message.clientContent?.turnComplete) this.reset();
    for (const response of message.toolResponse?.functionResponses || []) this.tools.push(response.name);
  }

  // 傳入一則伺服器訊息，回傳現在應該處理的訊息；疑似重複的語音與字幕會先留著。
  process(message) {
    const output = this.filter(message);
    for (const item of output) {
      for (const part of item.serverContent?.modelTurn?.parts || []) {
        const duration = ((part.inlineData?.data?.length || 0) * 0.75) / PCM_BYTES_PER_MS;
        if (duration) this.playbackEndsAt = Math.max(this.now(), this.playbackEndsAt) + duration;
      }
    }
    return output;
  }

  filter(message) {
    if (message.setupComplete) {
      const output = [...this.release(), message];
      this.reset();
      return output;
    }
    const content = message.serverContent;
    if (!content) return [message];
    if (content.interrupted) {
      this.reset();
      return [message];
    }
    if (content.inputTranscription?.text?.trim()) this.userInput = true;

    const chunk = content.outputTranscription?.text || "";
    const before = this.text.length;
    const normalized = normalize(chunk);
    this.text += normalized.text;
    this.raw += chunk;
    const hasOutput = Boolean(chunk || content.modelTurn?.parts?.length);
    if (hasOutput && !this.hasOutput) {
      this.hasOutput = true;
      this.closeToPrevious = this.now() <= this.playbackEndsAt + REPEAT_WINDOW_MS;
    }

    for (const part of content.modelTurn?.parts || []) {
      if (part.inlineData?.data) this.audio = digestAudio(this.audio, part.inlineData.data);
    }

    const match = this.findRepeat();
    if (!this.text && this.held.length && this.now() - this.heldSince > MAX_WAIT_FOR_TEXT_MS) this.gaveUp = true;

    // 內容都到了卻還不夠像重複，就別等可能晚很多的 turnComplete，免得句尾出現空檔。
    if (content.generationComplete && match && !isDuplicate(match)) this.gaveUp = true;

    let output;
    if (!match || this.gaveUp || (!hasOutput && !this.held.length)) {
      output = [...this.release(), message];
      if (content.turnComplete) this.finishTurn(match, false);
      return output;
    }

    output = [];
    const { modelTurn, outputTranscription, ...rest } = content;
    if (hasOutput) {
      let heldText = chunk;
      // 這一塊前半仍屬於第一段回覆，照常顯示。
      if (match.start > before) {
        const split = normalized.offsets[match.start - before];
        heldText = chunk.slice(split);
        output.push({ serverContent: { outputTranscription: { text: chunk.slice(0, split) } } });
      }
      if (!this.held.length) this.heldSince = this.now();
      this.held.push({ serverContent: {
        ...(modelTurn && { modelTurn }),
        ...(heldText && { outputTranscription: { ...outputTranscription, text: heldText } }),
      } });
    }
    if (content.turnComplete) {
      const removed = isDuplicate(match);
      if (removed) this.held = [];
      else output.push(...this.release());
      this.finishTurn(match, removed);
    }
    const { serverContent, ...others } = message;
    if (Object.keys(rest).length || Object.keys(others).length) output.push({ ...others, serverContent: rest });
    return output;
  }

  release() {
    return this.held.splice(0);
  }

  // 目前講到的內容是否正在重複：先比對上一回合，再比對這一回合自己的開頭。
  findRepeat() {
    if (!this.userInput && this.closeToPrevious && this.previous.length >= MIN_TURN_CHARS && repeatsFromStart(this.text, this.previous)) {
      return { kind: "turn", start: 0, repeated: this.text, reference: this.previous };
    }
    const head = this.text.slice(0, HEAD_CHARS);
    if (head.length < HEAD_CHARS) return null;
    for (let start = this.text.indexOf(head, MIN_WITHIN_CHARS); start !== -1; start = this.text.indexOf(head, start + 1)) {
      const reference = this.text.slice(0, start);
      const repeated = this.text.slice(start);
      if (!repeatsFromStart(repeated, reference)) continue;
      // 講到第三遍多半是刻意的（例如帶大家喊口號），整段保留。
      return repeated.length > reference.length ? null : { kind: "within-turn", start, repeated, reference };
    }
    return null;
  }

  finishTurn(match, removed) {
    if (!this.hasOutput) return; // 只有工具呼叫的回合：保留先前的紀錄繼續等
    const duplicate = isDuplicate(match);
    if (duplicate) {
      this.report(match.kind, match.reference, match.repeated, removed);
    } else if (this.previous && this.text) {
      const kept = this.text.length >= MIN_TURN_CHARS
        && isDuplicate({ repeated: this.text, reference: this.previous })
        && repeatsFromStart(this.text, this.previous);
      // 使用者沒說話而模型又開口，或保留下來的相同回覆，都留下紀錄供判讀。
      if (!this.userInput || kept) {
        this.report(kept ? "kept" : "consecutive", this.previous, this.text, false);
      }
    }
    this.previous = duplicate ? match.reference : this.text;
    if (!duplicate) this.previousAudio = this.audio;
    else if (match.kind === "within-turn") this.previousAudio = null; // 分不出第一段的語音到哪裡
    this.startTurn();
  }

  report(kind, reference, repeated, removed) {
    this.onReport?.({
      at: this.now(),
      kind,
      removed,
      similarity: textSimilarity(reference, repeated),
      sameAudio: kind === "within-turn" || !this.previousAudio?.bytes ? null
        : this.previousAudio.bytes === this.audio.bytes && this.previousAudio.hash === this.audio.hash,
      userInput: this.userInput,
      tools: [...this.tools],
      preview: this.raw.trim().slice(0, 60),
    });
  }
}

function isDuplicate(match) {
  return Boolean(match)
    && match.repeated.length >= (match.kind === "within-turn" ? MIN_WITHIN_CHARS : MIN_TURN_CHARS)
    && match.repeated.length >= match.reference.length * MIN_COVERAGE;
}

export class GuardedLiveSession extends LiveSession {
  constructor(config, callbacks = {}) {
    super(config, callbacks);
    this.duplicateGuard = new DuplicateReplyGuard({
      onReport: (report) => {
        const { preview, ...detail } = report; // log 不記對話內容
        this.log("repeatedReply", detail);
        callbacks.onRepeatedReply?.(report);
      },
    });
  }

  handleMessage(message) {
    for (const item of this.duplicateGuard.process(message)) super.handleMessage(item);
  }

  send(message) {
    this.duplicateGuard.noteSent(message);
    super.send(message);
  }
}

const KIND_LABELS = {
  turn: "重複：多講了一個回合",
  "within-turn": "重複：同一回合內講了兩遍",
  kept: "相同的回覆，但可能是你要求的，已保留",
  consecutive: "沒有新輸入，模型又開口（內容不同）",
};

export function describeRepeatedReply(report) {
  const percent = `相似度 ${Math.round(report.similarity * 100)}%`;
  const between = [
    report.userInput ? "聽到或收到你的輸入" : "",
    report.tools.length ? `回覆工具：${report.tools.join("、")}` : "",
  ].filter(Boolean).join("；") || "沒有輸入或工具";
  const duplicate = report.kind === "turn" || report.kind === "within-turn";
  return {
    title: KIND_LABELS[report.kind],
    detail: [percent, ...(report.sameAudio === null ? [] : [`語音資料${report.sameAudio ? "完全相同" : "不同"}`]), `期間：${between}`, ...(duplicate ? [report.removed ? "已移除" : "未移除"] : [])].join(" · "),
    duplicate,
  };
}
