// Port of Deskmate's luna/motion (LunaMotion.kt), core/AvatarSprites.kt and core/LipSync.kt, without any DOM.
// Units are sprite pixels (400x504) and degrees; keep the numbers in step with Deskmate.
export const LunaGeometry = Object.freeze({ W: 400, H: 504 });

export const LunaMotionConfig = Object.freeze({
  COLS: 24, ROWS: 30,
  PIVOT_X: 200, PIVOT_Y: 250,
  HAIR_PIVOT_X: 200, HAIR_PIVOT_Y: 100,
  FACE_X: 200, FACE_Y: 150, FACE_RX: 70, FACE_RY: 95,
  HEAD_FADE_A: 238, HEAD_FADE_B: 282,
  BODY_RAMP_A: 255, BODY_RAMP_B: 305, BODY_FALL_A: 340, BODY_FALL_B: 504,
  HAIR_RAMP_A: 0.95, HAIR_RAMP_B: 1.45,
  FACE_INNER_A: 0.6, FACE_INNER_B: 1.3,
  BREATH_PERIOD_S: 4.6, BREATH_LIFT_PX: 1.6, BREATH_EXPAND: 0.0035,
  DEEP_BREATH_MIN_S: 10, DEEP_BREATH_MAX_S: 20,
  BLINK_CLOSE_MS: 60, BLINK_HOLD_MS: 40, BLINK_OPEN_MS: 100, DOUBLE_BLINK_CHANCE: 0.15,
  BLINK_GAP_MIN_MS: 3200, BLINK_GAP_MAX_MS: 6200,
  GLANCE_GAP_MIN_MS: 6000, GLANCE_GAP_MAX_MS: 12000, GLANCE_MIN_MS: 600, GLANCE_MAX_MS: 1200,
  FADE_MS: 180, MOUTH_FADE_MS: 55, LOOK_FADE_MS: 120,
  EYE_LEAD: 0.35, AIM_LINGER_MS: 3500, SHY_LINGER_MS: 1200,
  PARALLAX_X_PX: 2, PARALLAX_Y_PX: 1.3, NOD_PX: 1,
  SPEAK_ROT_DEG: 0.6, SWAY_ROT_DEG: 0.5, SWAY_X_PX: 0.6, SWAY_Y_PX: 0.4,
  LISTENING: { rot: -1.2, tx: 0, ty: 0.6 },
  THINKING: { rot: 1.2, tx: 0.6, ty: -0.3 },
  TAP_KICK: { ty: 35, rot: 12, tx: -9 },
  WAKE_KICK: { ty: -30, rot: -7, tx: 0 },
});

const C = LunaMotionConfig;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

const approach = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));
const noise = (t, s) => 0.5 * Math.sin(1.3 * t + s) + 0.3 * Math.sin(2.1 * t + 1.7 * s) + 0.2 * Math.sin(0.7 * t + 2.9 * s);

class Spring {
  constructor(w, z) { this.w = w; this.z = z; this.x = 0; this.v = 0; this.target = 0; }

  step(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i += 1) {
      this.v += (this.w * this.w * (this.target - this.x) - 2 * this.z * this.w * this.v) * h;
      this.x += this.v * h;
    }
  }
}

/** Body language: a handful of springs plus slow noise, advanced once per frame; blink and glance share the clock. */
export class LunaMotion {
  constructor(random = Math.random) {
    this.random = random;
    this.rot = new Spring(6, 0.75); this.tx = new Spring(6, 0.8); this.ty = new Spring(6, 0.75);
    this.hairRot = new Spring(6.5, 0.3); this.hairX = new Spring(6.5, 0.3);
    this.gaze = new Spring(4, 0.9); this.gazeY = new Spring(4, 0.9);
    this.nod = new Spring(14, 0.8); this.shift = new Spring(2.2, 1);
    this.rotDeg = 0; this.txPx = 0; this.tyPx = 0; this.lookX = 0; this.lookY = 0;
    this.hairExtraDeg = 0; this.hairXPx = 0; this.breath = 0; this.breathLiftPx = 0; this.shiftXPx = 0;
    this.eyeX = 0; this.glanceDir = 0; this.blinkAmount = 0;
    this.started = false; this.phase = 0; this.deep = false; this.ampMul = 1;
    this.nextShiftMs = 0; this.nextDeepMs = 0;
    this.nextBlinkMs = 0; this.blinkStartMs = -Infinity; this.secondBlinkMs = -1;
    this.nextGlanceMs = 0; this.glanceEndMs = 0;
  }

  kick({ ty, rot, tx }) { this.ty.v += ty; this.rot.v += rot; this.tx.v += tx; }
  /** Pressed or touched: she shrinks back a little. */
  tap() { this.kick(C.TAP_KICK); }
  /** A session starts: she lifts her head. */
  wake() { this.kick(C.WAKE_KICK); }

  rand(a, b) { return a + this.random() * (b - a); }

  /** input: { listening, thinking, speaking, level, aiming, aimX, aimY } */
  step(dtSec, nowMs, input = {}) {
    // Wider than Deskmate's 50 ms so the throttled idle frame rate still runs in real time.
    const dt = clamp(dtSec, 0, 0.1);
    if (!this.started) {
      this.started = true;
      this.nextBlinkMs = nowMs + 2000; this.nextGlanceMs = nowMs + 4000;
      this.nextShiftMs = nowMs + 12000; this.nextDeepMs = nowMs + 9000;
    }
    const t = nowMs / 1000;
    const pose = input.listening ? C.LISTENING : input.thinking ? C.THINKING : null;
    this.rot.target = pose?.rot ?? 0; this.tx.target = pose?.tx ?? 0; this.ty.target = pose?.ty ?? 0;

    // The eyes lead (gaze is the raw aim), the head follows through a slower spring.
    const gx = input.aiming ? clamp(input.aimX, -1, 1) : 0;
    const gy = input.aiming ? clamp(input.aimY, -1, 1) : 0;
    this.gaze.target = gx; this.gazeY.target = gy; this.eyeX = gx;
    const level = input.level || 0;
    this.nod.target = input.speaking ? level : 0;

    if (nowMs >= this.nextShiftMs) {
      this.shift.target = (this.random() < 0.5 ? -1 : 1) * this.rand(0.6, 1.4);
      this.nextShiftMs = nowMs + this.rand(C.DEEP_BREATH_MIN_S, C.DEEP_BREATH_MAX_S) * 1000;
    }
    if (nowMs >= this.nextDeepMs) {
      this.deep = true;
      this.nextDeepMs = nowMs + this.rand(C.DEEP_BREATH_MIN_S, C.DEEP_BREATH_MAX_S) * 1000;
    }
    for (const spring of [this.rot, this.tx, this.ty, this.hairRot, this.hairX, this.gaze, this.gazeY, this.nod, this.shift]) spring.step(dt);

    const lv = this.nod.x;
    const speakRot = input.speaking ? noise(t * 1.1, 3) * C.SPEAK_ROT_DEG * lv : 0;

    // Breathing: slow and uneven, now and then a deeper one.
    this.phase += dt / C.BREATH_PERIOD_S;
    if (this.phase >= 1) { this.phase -= 1; this.ampMul = this.deep ? 1.8 : 1; this.deep = false; }
    this.breath = this.phase < 0.4 ? smoothstep(0, 0.4, this.phase) : 1 - smoothstep(0.4, 1, this.phase);
    this.breathLiftPx = C.BREATH_LIFT_PX * this.ampMul;
    this.shiftXPx = this.shift.x;

    this.rotDeg = this.rot.x + noise(t * 0.35, 1) * C.SWAY_ROT_DEG + speakRot + this.shiftXPx * -0.25;
    this.txPx = this.tx.x + noise(t * 0.3, 5) * C.SWAY_X_PX + this.shiftXPx * 0.4;
    this.tyPx = this.ty.x + noise(t * 0.27, 9) * C.SWAY_Y_PX + lv * C.NOD_PX - 0.35 * this.breath;
    this.hairRot.target = this.rotDeg; this.hairX.target = this.txPx;
    this.hairExtraDeg = this.hairRot.x - this.rotDeg + noise(t * 0.5, 7) * 0.25;
    this.hairXPx = this.hairX.x - this.txPx;
    this.lookX = this.gaze.x; this.lookY = this.gazeY.x;

    this.stepBlink(nowMs);
    this.stepGlance(nowMs);
  }

  stepBlink(nowMs) {
    if (this.secondBlinkMs >= 0 && this.secondBlinkMs <= nowMs) { this.blinkStartMs = this.secondBlinkMs; this.secondBlinkMs = -1; }
    if (nowMs >= this.nextBlinkMs) {
      this.blinkStartMs = nowMs;
      if (this.random() < C.DOUBLE_BLINK_CHANCE) this.secondBlinkMs = nowMs + 280;
      this.nextBlinkMs = nowMs + this.rand(C.BLINK_GAP_MIN_MS, C.BLINK_GAP_MAX_MS);
    }
    const age = nowMs - this.blinkStartMs;
    const close = C.BLINK_CLOSE_MS;
    const hold = C.BLINK_HOLD_MS;
    const open = C.BLINK_OPEN_MS;
    this.blinkAmount = age < 0 ? 0
      : age < close ? smoothstep(0, 1, age / close)
        : age < close + hold ? 1
          : age < close + hold + open ? 1 - smoothstep(0, 1, (age - close - hold) / open) : 0;
  }

  stepGlance(nowMs) {
    if (this.glanceDir === 0 && nowMs >= this.nextGlanceMs) {
      this.glanceDir = this.random() < 0.5 ? -1 : 1;
      this.glanceEndMs = nowMs + this.rand(C.GLANCE_MIN_MS, C.GLANCE_MAX_MS);
    } else if (this.glanceDir !== 0 && nowMs >= this.glanceEndMs) {
      this.glanceDir = 0;
      this.nextGlanceMs = nowMs + this.rand(C.GLANCE_GAP_MIN_MS, C.GLANCE_GAP_MAX_MS);
    }
  }

  /** Which way the eyes look right now: -1 / 1 for the glance sprites, 0 for straight ahead. */
  gazeDir(idleGaze) {
    if (!idleGaze) return 0;
    return Math.abs(this.eyeX) > C.EYE_LEAD ? Math.sign(this.eyeX) : this.glanceDir;
  }
}

/** Which layers of the face are visible, and how much. */
export class LunaLayers {
  constructor(initial) {
    this.cur = initial; this.prev = initial; this.fade = 1;
    this.mouth = 0; this.look = 0; this.lookDir = 1;
  }

  /** mouthIdx is the 1-based overlay (1..3) or 0; mouth eases through the levels in between. lookDirTarget -1/1 for a glance sprite or 0. */
  step(dt, expression, mouthIdx, lookDirTarget) {
    if (expression !== this.cur) { this.prev = this.cur; this.cur = expression; this.fade = 0; }
    this.fade = Math.min(1, this.fade + dt / (C.FADE_MS / 1000));
    const mouthRate = 1000 / C.MOUTH_FADE_MS;
    this.mouth = approach(this.mouth, mouthIdx, mouthRate, dt);
    if (lookDirTarget !== 0) this.lookDir = lookDirTarget;
    this.look = approach(this.look, lookDirTarget !== 0 ? 1 : 0, 1000 / C.LOOK_FADE_MS, dt);
  }

  get crossfade() { return smoothstep(0, 1, this.fade); }
}

/** The grid Luna's picture is stretched over; deform() moves its points for the current pose. */
export class LunaMesh {
  constructor() {
    this.cols = C.COLS;
    this.rows = C.ROWS;
    this.vertexCount = (this.cols + 1) * (this.rows + 1);
    this.rest = new Float32Array(this.vertexCount * 2);
    this.head = new Float32Array(this.vertexCount);
    this.body = new Float32Array(this.vertexCount);
    this.hair = new Float32Array(this.vertexCount);
    this.face = new Float32Array(this.vertexCount);
    for (let j = 0; j <= this.rows; j += 1) {
      for (let i = 0; i <= this.cols; i += 1) {
        const k = j * (this.cols + 1) + i;
        const x = i / this.cols * LunaGeometry.W;
        const y = j / this.rows * LunaGeometry.H;
        this.rest[2 * k] = x; this.rest[2 * k + 1] = y;
        const r = Math.hypot((x - C.FACE_X) / C.FACE_RX, (y - C.FACE_Y) / C.FACE_RY);
        this.head[k] = 1 - smoothstep(C.HEAD_FADE_A, C.HEAD_FADE_B, y);
        this.body[k] = smoothstep(C.BODY_RAMP_A, C.BODY_RAMP_B, y) * (1 - smoothstep(C.BODY_FALL_A, C.BODY_FALL_B, y));
        this.hair[k] = smoothstep(C.HAIR_RAMP_A, C.HAIR_RAMP_B, r);
        this.face[k] = 1 - smoothstep(C.FACE_INNER_A, C.FACE_INNER_B, r);
      }
    }
  }

  /** Fills out (x, y pairs in sprite pixels) with the moved grid. */
  deform(m, out) {
    const rad = Math.PI / 180;
    const cs = Math.cos(m.rotDeg * rad), sn = Math.sin(m.rotDeg * rad);
    const hc = Math.cos(m.hairExtraDeg * rad), hs = Math.sin(m.hairExtraDeg * rad);
    for (let k = 0; k < this.vertexCount; k += 1) {
      const x = this.rest[2 * k], y = this.rest[2 * k + 1];
      const hw = this.head[k], bw = this.body[k];
      let dx = 0, dy = 0;
      if (hw > 0) {
        const rx = x - C.PIVOT_X, ry = y - C.PIVOT_Y;
        dx += hw * (rx * cs - ry * sn - rx + m.txPx);
        dy += hw * (rx * sn + ry * cs - ry + m.tyPx);
        // Features move more than the hair outline, which reads as the head turning.
        const par = 0.35 + 0.65 * this.face[k];
        dx += hw * par * m.lookX * C.PARALLAX_X_PX; dy += hw * par * m.lookY * C.PARALLAX_Y_PX;
        const hr = this.hair[k] * hw;
        if (hr > 0) {
          const qx = x - C.HAIR_PIVOT_X, qy = y - C.HAIR_PIVOT_Y;
          dx += hr * (qx * hc - qy * hs - qx + m.hairXPx);
          dy += hr * (qx * hs + qy * hc - qy);
        }
      }
      if (bw > 0) {
        dy -= bw * m.breathLiftPx * m.breath;
        dx += bw * ((x - 200) * C.BREATH_EXPAND * m.breath + m.shiftXPx);
      }
      out[2 * k] = x + dx; out[2 * k + 1] = y + dy;
    }
    return out;
  }

  /** Triangle indices of the grid, two per cell. */
  indices() {
    const idx = new Uint16Array(this.cols * this.rows * 6);
    let n = 0;
    for (let j = 0; j < this.rows; j += 1) {
      for (let i = 0; i < this.cols; i += 1) {
        const a = j * (this.cols + 1) + i, b = a + 1, d = a + this.cols + 1, e = d + 1;
        idx.set([a, b, d, b, e, d], n);
        n += 6;
      }
    }
    return idx;
  }
}

/** Excited, amused and surprised keep their own talking frames: neutral lips over a wide smile would double the mouth. */
export const OWN_TALK = Object.freeze(["excited", "amused", "surprised"]);

/** The face to show over the reply's own emotion, as in Deskmate's AvatarLogic. */
export function selectFace({ emotion, shy, searching, listening, speaking }) {
  if (listening) return "curious";
  if (shy) return "embarrassed";
  if (searching && !speaking && emotion === "neutral") return "thoughtful";
  return emotion;
}

const MOUTH_SIZES = ["small", "mid", "large"];
const SMILES = ["excited", "amused"];

/** The widest lip shape a face opens to: the large smile reads as a laugh, not Luna's soft smile. */
export function mouthLimit(face) {
  return SMILES.includes(face) ? 2 : 3;
}

/** The mouth sprite for a lip shape (1..3), or null when closed. The wide smiles share one closed mouth, so they share its speech frames; surprised keeps its round one. */
export function selectMouth(face, shape) {
  if (!shape) return null;
  const prefix = face === "surprised" ? face : SMILES.includes(face) ? "smile" : "mouth";
  return `${prefix}_${MOUTH_SIZES[Math.min(shape, mouthLimit(face)) - 1]}`;
}

const SHAPE_UP = [0.12, 0.35, 0.65];
const SHAPE_HYSTERESIS = 0.06;

/** Quantizes level to closed (0) .. wide (3), staying put near a threshold to avoid flicker. */
export function lipShape(level, current) {
  let next = current;
  while (next < SHAPE_UP.length && level >= SHAPE_UP[next]) next += 1;
  while (next > 0 && level < SHAPE_UP[next - 1] - SHAPE_HYSTERESIS) next -= 1;
  return next;
}

// Deskmate's floor of 1500 on 16-bit samples, for RMS in -1..1.
const LEVEL_FLOOR = 1500 / 32768;
const LEVEL_FRAME_SECONDS = 0.02;

/** Mouth openness from the voice RMS, relative to a slowly decaying peak, so no volume calibration is needed. */
export class LipLevel {
  constructor() { this.reset(); }

  reset() { this.peak = LEVEL_FLOOR; this.level = 0; }

  next(rms, dt = LEVEL_FRAME_SECONDS) {
    const frames = dt / LEVEL_FRAME_SECONDS;
    this.peak = Math.max(this.peak * 0.998 ** frames, rms);
    // Map the audible range to 0..1 so ordinary syllables leave room for louder vowels.
    const target = Math.max(0, (rms / this.peak - 0.12) / 0.88);
    const rate = target > this.level ? 0.7 : 0.5;
    this.level += (target - this.level) * (1 - (1 - rate) ** frames);
    return this.level;
  }
}
