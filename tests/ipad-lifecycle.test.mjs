import test from "node:test";
import assert from "node:assert/strict";
import {
  DRAFT_KEY,
  buildTranscriptDraft,
  createDraftStore,
  createLifecycle,
  draftToHistoryInput,
  parseTranscriptDraft,
} from "../ipad/lifecycle.js";
import { createMemoryBackend } from "../js/platform/storage-backends.js";
import { createHistoryEntry } from "../js/history.js";

test("draft serialization keeps mode, source title, start time and valid lines only", () => {
  const draft = buildTranscriptDraft({
    mode: "reading",
    sourceTitle: "文章",
    startedAt: 1000,
    now: 5000,
    lines: [
      { role: "user", text: "你好" },
      { role: "model", text: "  " },
      { role: "system", text: "x" },
      { role: "model", text: "嗨" },
    ],
  });
  assert.deepEqual(draft, {
    version: 1,
    mode: "reading",
    source: { title: "文章" },
    startedAt: 1000,
    savedAt: 5000,
    lines: [{ role: "user", text: "你好" }, { role: "model", text: "嗨" }],
  });
  assert.equal(buildTranscriptDraft({ mode: "companion", lines: [] }), null);
  assert.deepEqual(parseTranscriptDraft(JSON.parse(JSON.stringify(draft))), draft);
});

test("malformed drafts are ignored and converted to history input", () => {
  assert.equal(parseTranscriptDraft(null), null);
  assert.equal(parseTranscriptDraft({ version: 2, lines: [{ role: "user", text: "a" }] }), null);
  assert.equal(parseTranscriptDraft({ version: 1, lines: [] }), null);
  const draft = parseTranscriptDraft({ version: 1, mode: "companion", savedAt: 9, lines: [{ role: "user", text: "a" }] });
  assert.equal(draft.startedAt, 9);
  const input = draftToHistoryInput(draft);
  assert.deepEqual(input.sources, []);
  const entry = createHistoryEntry(input);
  assert.equal(entry.mode, "companion");
  assert.equal(entry.endedAt, 9);
  const reading = draftToHistoryInput(buildTranscriptDraft({ mode: "reading", sourceTitle: "T", lines: [{ role: "user", text: "q" }] }));
  assert.deepEqual(createHistoryEntry(reading).sourceTitles, ["T"]);
});

test("draft store round-trips through a storage backend and clears", async () => {
  const backend = createMemoryBackend();
  const store = createDraftStore(backend);
  assert.equal(await store.load(), null);
  const draft = buildTranscriptDraft({ mode: "companion", lines: [{ role: "user", text: "hi" }] });
  await store.save(draft);
  assert.deepEqual(await backend.get("local", DRAFT_KEY), draft);
  assert.deepEqual(await store.load(), draft);
  await store.clear();
  assert.equal(await store.load(), null);
});

function fakeEnvironment() {
  const documentTarget = new EventTarget();
  const windowTarget = new EventTarget();
  const locks = [];
  const env = {
    document: Object.assign(documentTarget, { visibilityState: "visible" }),
    navigator: {
      wakeLock: {
        async request(type) {
          const lock = Object.assign(new EventTarget(), { type, released: false });
          lock.release = async () => { lock.released = true; lock.dispatchEvent(new Event("release")); };
          locks.push(lock);
          return lock;
        },
      },
    },
    addEventListener: (...args) => windowTarget.addEventListener(...args),
    removeEventListener: (...args) => windowTarget.removeEventListener(...args),
  };
  const setVisibility = (value) => { env.document.visibilityState = value; documentTarget.dispatchEvent(new Event("visibilitychange")); };
  return { env, locks, windowTarget, setVisibility };
}

test("wake lock is held during a conversation, re-acquired when visible, and released at the end", async () => {
  const { env, locks, setVisibility } = fakeEnvironment();
  const events = [];
  let clock = 1000;
  const lifecycle = createLifecycle({
    env,
    now: () => clock,
    getWakeLockWanted: () => true,
    onHidden: () => events.push("hidden"),
    onVisible: ({ hiddenMs }) => events.push(`visible:${hiddenMs}`),
  });
  await lifecycle.setConversationActive(true);
  assert.equal(locks.length, 1);
  assert.equal(lifecycle.wakeLockHeld, true);

  setVisibility("hidden");
  await locks[0].release(); // The system releases the lock when the page is hidden.
  assert.equal(lifecycle.wakeLockHeld, false);
  clock = 4500;
  setVisibility("visible");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(locks.length, 2);
  assert.equal(lifecycle.wakeLockHeld, true);
  assert.deepEqual(events, ["hidden", "visible:3500"]);

  await lifecycle.setConversationActive(false);
  assert.equal(locks[1].released, true);
  assert.equal(lifecycle.wakeLockHeld, false);
  await lifecycle.dispose();
});

test("keepAwake=false never requests a lock and pagehide reports hidden", async () => {
  const { env, locks, windowTarget } = fakeEnvironment();
  let hidden = 0;
  let wanted = false;
  const lifecycle = createLifecycle({ env, getWakeLockWanted: () => wanted, onHidden: () => { hidden += 1; } });
  await lifecycle.setConversationActive(true);
  assert.equal(locks.length, 0);
  wanted = true;
  await lifecycle.refresh();
  assert.equal(locks.length, 1);
  windowTarget.dispatchEvent(new Event("pagehide"));
  assert.equal(hidden, 1);
  await lifecycle.dispose();
  assert.equal(locks[0].released, true);
});

test("unsupported wake lock and refused requests are ignored; draft timer follows the conversation", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { env } = fakeEnvironment();
  env.navigator.wakeLock.request = async () => { throw new DOMException("denied", "NotAllowedError"); };
  let ticks = 0;
  const lifecycle = createLifecycle({ env, draftIntervalMs: 30000, onDraftTick: () => { ticks += 1; } });
  await lifecycle.setConversationActive(true);
  assert.equal(lifecycle.wakeLockHeld, false);
  t.mock.timers.tick(30000);
  t.mock.timers.tick(30000);
  assert.equal(ticks, 2);
  await lifecycle.setConversationActive(false);
  t.mock.timers.tick(60000);
  assert.equal(ticks, 2);
  const bare = createLifecycle({ env: { document: env.document, navigator: {} } });
  await bare.setConversationActive(true);
  assert.equal(bare.wakeLockHeld, false);
  await bare.dispose();
  await lifecycle.dispose();
});
