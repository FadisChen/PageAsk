import test from "node:test";
import assert from "node:assert/strict";
import { BrowserAudioEngine } from "../js/audio.js";
import { LiveSession } from "../js/gemini.js";
import { createCameraSource } from "../js/screen-share.js";

function fakeContextClass(log) {
  return class FakeContext {
    constructor() { this.state = "suspended"; log.created += 1; }
    resume() { log.resumes += 1; this.state = "running"; this.onstatechange?.(); return Promise.resolve(); }
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    createAnalyser() { return { connect() {}, disconnect() {} }; }
    async close() { this.state = "closed"; }
  };
}

test("prepare() creates and resumes the AudioContext synchronously and start() reuses it", async () => {
  const log = { created: 0, resumes: 0 };
  const original = globalThis.AudioContext;
  globalThis.AudioContext = fakeContextClass(log);
  try {
    const states = [];
    const audio = new BrowserAudioEngine({ onStateChange: (state) => states.push(state) });
    const context = audio.prepare();
    assert.equal(log.created, 1);
    assert.equal(log.resumes, 1, "resume must be called inside the gesture");
    assert.equal(audio.prepare(), context);
    await audio.start({ captureMicrophone: false });
    assert.equal(log.created, 1);
    assert.deepEqual(states, ["running", "running"]);
    context.state = "interrupted";
    assert.equal(await audio.resume(), true);
    assert.equal(audio.contextState, "running");
    await audio.stop();
    assert.equal(audio.contextState, "closed");
    assert.equal(await audio.resume(), false);
  } finally {
    globalThis.AudioContext = original;
  }
});

test("start() without prepare() still works for the extension", async () => {
  const log = { created: 0, resumes: 0 };
  const original = globalThis.AudioContext;
  globalThis.AudioContext = fakeContextClass(log);
  try {
    const audio = new BrowserAudioEngine();
    await audio.start({ captureMicrophone: false });
    assert.equal(log.created, 1);
    await audio.stop();
  } finally {
    globalThis.AudioContext = original;
  }
});

test("camera source asks for the requested facing mode and defaults to the front camera", async () => {
  const requests = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: { getUserMedia: async (constraints) => { requests.push(constraints); throw new Error("stop"); } },
  } });
  try {
    await assert.rejects(createCameraSource({}).start(), /stop/);
    await assert.rejects(createCameraSource({}, { facingMode: "environment" }).start(), /stop/);
    assert.equal(requests[0].video.facingMode, "user");
    assert.equal(requests[1].video.facingMode, "environment");
  } finally {
    Object.defineProperty(globalThis, "navigator", original);
  }
});

test("LiveSession.resume() reconnects only when the socket is gone or forced", () => {
  const originalWebSocket = globalThis.WebSocket;
  const sockets = [];
  class FakeSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.closed = false; sockets.push(this); }
    send() {}
    close() { this.closed = true; }
  }
  globalThis.WebSocket = FakeSocket;
  try {
    const statuses = [];
    const session = new LiveSession({ apiKey: "k", systemInstruction: "測試" }, { onStatus: (status) => statuses.push(status) });
    assert.equal(session.resume(), false, "stopped sessions never reconnect");
    session.start();
    assert.equal(sockets.length, 1);
    session.ready = true;
    assert.equal(session.resume(), false);
    assert.equal(sockets.length, 1);
    session.failures = 2;
    assert.equal(session.resume({ force: true }), true);
    assert.equal(sockets.length, 2);
    assert.equal(sockets[0].closed, true);
    assert.equal(session.failures, 0);
    assert.equal(statuses.at(-1), "reconnecting");
    // The stale socket closing later must not schedule another reconnect.
    session.handleClose(sockets[0], { code: 1006 });
    assert.equal(session.reconnectTimer, null);
    session.ready = false;
    sockets[1].readyState = 3;
    assert.equal(session.resume(), true);
    assert.equal(sockets.length, 3);
    session.stop();
  } finally {
    globalThis.WebSocket = originalWebSocket;
  }
});
