import assert from "node:assert/strict";
import test from "node:test";
import {
  LipLevel, LunaLayers, LunaMesh, LunaMotion, lipShape, mouthLimit, selectFace, selectMouth,
} from "../js/avatar/luna-motion.js";

function seeded(seed = 7) {
  let value = seed;
  return () => ((value = (value * 48271) % 2147483647) / 2147483647);
}

/** Largest displacement of any grid point that matches, over a run of frames. */
function peakShift(input, { seconds = 30, before, where = () => true } = {}) {
  const motion = new LunaMotion(seeded());
  const mesh = new LunaMesh();
  const out = new Float32Array(mesh.rest.length);
  let peak = 0;
  motion.step(0.016, 0, input);
  before?.(motion);
  for (let frame = 1; frame * 16 < seconds * 1000; frame += 1) {
    motion.step(0.016, frame * 16, input);
    mesh.deform(motion, out);
    for (let k = 0; k < mesh.vertexCount; k += 1) {
      const x = mesh.rest[2 * k], y = mesh.rest[2 * k + 1];
      if (where(x, y)) peak = Math.max(peak, Math.hypot(out[2 * k] - x, out[2 * k + 1] - y));
    }
  }
  return peak;
}

const face = (x, y) => Math.hypot((x - 200) / 70, (y - 150) / 95) < 0.6;

test("an idle Luna barely moves her face but is never still", () => {
  const peak = peakShift({}, { where: face });
  assert.ok(peak > 0.5 && peak < 5, `${peak}`);
});

test("every state keeps the face within a few pixels", () => {
  for (const input of [
    { listening: true }, { thinking: true }, { speaking: true, level: 1 },
    { aiming: true, aimX: 1, aimY: -1 }, { aiming: true, aimX: -1, aimY: 1 },
  ]) {
    const peak = peakShift(input, { where: face });
    assert.ok(peak < 7, `${JSON.stringify(input)}: ${peak}`);
  }
});

test("a tap shrinks her back a little and settles", () => {
  const tapped = peakShift({}, { seconds: 2, before: (motion) => motion.tap(), where: face });
  assert.ok(tapped > 1 && tapped < 12, `${tapped}`);
  const motion = new LunaMotion(seeded());
  const calm = new LunaMotion(seeded());
  motion.tap();
  for (let frame = 0; frame < 300; frame += 1) { motion.step(0.016, frame * 16); calm.step(0.016, frame * 16); }
  assert.ok(Math.abs(motion.txPx - calm.txPx) < 0.05 && Math.abs(motion.rotDeg - calm.rotDeg) < 0.05);
});

test("the bottom edge of the picture stays put", () => {
  assert.ok(peakShift({ speaking: true, level: 1 }, { before: (motion) => motion.tap(), where: (_x, y) => y >= 504 }) < 0.01);
});

test("a blink closes fully and opens again", () => {
  const motion = new LunaMotion(seeded());
  const seen = [];
  for (let now = 0; now < 2900; now += 10) { motion.step(0.01, now); seen.push(motion.blinkAmount); }
  assert.equal(Math.max(...seen), 1);
  assert.equal(seen.at(-1), 0);
});

test("the throttled idle frame rate keeps real time", () => {
  const motion = new LunaMotion(seeded());
  motion.step(0.05, 0);
  const before = motion.phase;
  motion.step(0.1, 100);
  assert.ok(Math.abs(motion.phase - before - 0.1 / 4.6) < 1e-9);
});

test("the eyes only look at the pointer or glance while idle", () => {
  const motion = new LunaMotion(seeded());
  motion.step(0.016, 0, { aiming: true, aimX: 1 });
  assert.equal(motion.gazeDir(true), 1);
  assert.equal(motion.gazeDir(false), 0);
});

test("a new face dissolves in over about a fifth of a second", () => {
  const layers = new LunaLayers("neutral");
  layers.step(0.016, "happy", 0, 0);
  assert.ok(layers.fade < 1);
  assert.equal(layers.prev, "neutral");
  for (let i = 0; i < 12; i += 1) layers.step(0.016, "happy", 0, 0);
  assert.equal(layers.crossfade, 1);
});

test("faces follow Deskmate's rules", () => {
  const base = { emotion: "neutral", shy: false, searching: false, listening: false, speaking: false };
  assert.equal(selectFace({ ...base, listening: true, shy: true }), "curious");
  assert.equal(selectFace({ ...base, shy: true, searching: true }), "embarrassed");
  assert.equal(selectFace({ ...base, searching: true }), "thoughtful");
  assert.equal(selectFace({ ...base, searching: true, emotion: "happy" }), "happy");
});

test("speech uses three distinct overlays and returns to the closed face", () => {
  for (const face of ["surprised", "neutral", "happy"]) {
    const prefix = face === "surprised" ? "surprised" : "mouth";
    assert.deepEqual([0, 1, 2, 3].map((shape) => selectMouth(face, shape)),
      [null, `${prefix}_small`, `${prefix}_mid`, `${prefix}_large`]);
    const layers = new LunaLayers(face);
    for (const shape of [1, 2, 3, 2, 1, 0]) {
      for (let i = 0; i < 20; i += 1) layers.step(0.02, face, shape, 0);
      assert.equal(Math.round(layers.mouth), shape);
    }
  }
});

test("excited and amused stop at the mid smile", () => {
  for (const face of ["excited", "amused"]) {
    assert.equal(mouthLimit(face), 2);
    assert.deepEqual([0, 1, 2, 3].map((shape) => selectMouth(face, shape)), [null, "smile_small", "smile_mid", "smile_mid"]);
  }
  assert.equal(mouthLimit("neutral"), 3);
  assert.equal(mouthLimit("surprised"), 3);
});

test("a fast change in volume moves through intermediate mouth openings in order", () => {
  const layers = new LunaLayers("amused");
  for (const target of [3, 0]) {
    const levels = new Set();
    for (let i = 0; i < 20; i += 1) {
      const previous = layers.mouth;
      layers.step(0.016, "amused", target, 0);
      assert.ok(Math.abs(target - layers.mouth) < Math.abs(target - previous));
      levels.add(Math.round(layers.mouth));
    }
    assert.deepEqual([...levels], target ? [1, 2, 3] : [2, 1, 0]);
  }
});

test("lip shapes have hysteresis", () => {
  for (const [level, current, expected] of [
    [0.1, 0, 0], [0.2, 0, 1], [0.9, 0, 3], [0.62, 2, 2], [0.33, 2, 2], [0.28, 2, 1], [0, 3, 0],
  ]) assert.equal(lipShape(level, current), expected, `${level} from ${current}`);
});

test("the lip level opens on speech and closes in silence", () => {
  const lip = new LipLevel();
  let level = 0;
  for (let i = 0; i < 10; i += 1) level = lip.next(0.2);
  assert.ok(level > 0.9);
  for (let i = 0; i < 20; i += 1) level = lip.next(0);
  assert.ok(level < 0.05);
});
