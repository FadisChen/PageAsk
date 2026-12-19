import { AVATAR_EMOTIONS, AVATAR_EMOTION_HOLD_SECONDS } from "./emotions.js";
import { LipLevel, LunaGeometry, LunaLayers, LunaMesh, LunaMotion, LunaMotionConfig, lipShape, mouthLimit, OWN_TALK, selectFace, selectMouth } from "./luna-motion.js";

const DEFAULT_STATE = "idle";
const { W, H } = LunaGeometry;
export const LUNA_SPRITE_KEYS = Object.freeze([...new Set([
  ...AVATAR_EMOTIONS.flatMap((name) => [`${name}_closed`, `${name}_blink`]),
  "neutral_look_left", "neutral_look_right",
  ...["neutral", ...OWN_TALK].flatMap((face) => [1, 2, 3].map((shape) => selectMouth(face, shape))),
])]);
// How long after the last words heard from the user she keeps listening attentively.
const USER_SPEECH_LINGER_SECONDS = 1.2;
// Gesture curves were made for a chest pivot on a 1163px-wide portrait; the mesh turns the head at the neck.
const GESTURE_NOD_SCALE = 0.35;
const GESTURE_LEAN_TO_DEG = (180 / Math.PI) * 2.2;

// Head motion for a single frontal photograph: pixel nods and radian leans
// around the chest pivot. Hand gestures fall back to a small nod and lean.
const GESTURE_MOTIONS = {
  nod: { duration: 1.3, motion: (t, env) => ({ nod: 4.5 * env * (0.5 - 0.5 * Math.cos(Math.PI * 4 * t)), lean: 0 }) },
  listen_nod: { duration: 0.9, motion: (t, env) => ({ nod: 2.5 * env * env, lean: 0 }) },
  shake_head: { duration: 1.4, motion: (t, env) => ({ nod: 0, lean: 0.007 * env * Math.sin(Math.PI * 6 * t) }) },
  tilt_head: { duration: 1.8, motion: (t, env) => ({ nod: 0.8 * env, lean: 0.011 * Math.min(1, env * 1.6) }) },
  bow: { duration: 1.9, motion: (t, env) => ({ nod: 8 * env, lean: 0 }) },
};
const DEFAULT_GESTURE_MOTION = { duration: 1.6, motion: (t, env) => ({ nod: 3 * env, lean: 0.004 * env }) };

export function getGestureMotion(name, time) {
  const { duration, motion } = GESTURE_MOTIONS[name] || DEFAULT_GESTURE_MOTION;
  if (time < 0 || time >= duration) return { nod: 0, lean: 0, done: time >= duration };
  const t = time / duration;
  return { ...motion(t, Math.sin(Math.PI * t)), done: false };
}

/** Luna as in Deskmate: whole-face sprites layered into one picture, then stretched over a moving grid. */
export class TrueManAvatarController {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true });
    this.context = this.gl ? null : canvas.getContext("2d", { alpha: true });
    this.texture = createCanvas(W, H);
    this.paint = this.texture.getContext("2d");
    this.sprites = new Map();
    this.mesh = new LunaMesh();
    this.moved = Float32Array.from(this.mesh.rest);
    this.clip = new Float32Array(this.mesh.rest.length);
    this.motion = new LunaMotion();
    this.layers = new LunaLayers("neutral");
    this.lip = new LipLevel();
    this.loaded = false;
    this.state = DEFAULT_STATE;
    this.emotion = "neutral";
    this.emotionHoldUntil = 0;
    this.emotionReleaseAt = null;
    this.elapsed = 0;
    this.rms = 0;
    this.mouthShape = 0;
    this.gesture = null;
    this.nextListenNodAt = 0;
    this.searching = false;
    this.userSpeakingUntil = 0;
    this.aim = { x: 0, y: 0 };
    this.aimUntil = 0;
    this.shyUntil = 0;
    this.blink = 0;
    this.drawnKey = "";
    this.textureDirty = false;
    this.motionMedia = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.reducedMotion = Boolean(this.motionMedia?.matches);
    this.motionListener = () => { this.reducedMotion = Boolean(this.motionMedia?.matches); };
    this.motionMedia?.addEventListener?.("change", this.motionListener);
    this.contextLost = (event) => { event.preventDefault(); this.program = null; };
    this.contextRestored = () => { this.initGl(); this.render(); };
    canvas.addEventListener("webglcontextlost", this.contextLost);
    canvas.addEventListener("webglcontextrestored", this.contextRestored);
    if (this.gl) this.initGl();
    this.resizeObserver = globalThis.ResizeObserver ? new ResizeObserver(() => this.resize()) : null;
    this.resizeObserver?.observe(canvas);
    this.resize();
  }

  async load(baseUrl) {
    const token = (this.loadToken || 0) + 1;
    this.loadToken = token;
    this.loaded = false;
    this.callbacks.onLoading?.(0);
    try {
      let done = 0;
      const entries = await Promise.all(LUNA_SPRITE_KEYS.map(async (key) => {
        const image = await loadImage(new URL(`${key}.webp`, baseUrl).href);
        if (token === this.loadToken) this.callbacks.onLoading?.(++done / LUNA_SPRITE_KEYS.length);
        return [key, image];
      }));
      if (token !== this.loadToken) return false;
      this.sprites = new Map(entries);
      this.loaded = true;
      this.drawnKey = "";
      this.compose();
      this.render();
      this.callbacks.onReady?.();
      return true;
    } catch (error) {
      if (token === this.loadToken) this.callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  }

  setState(state) {
    const next = state || DEFAULT_STATE;
    if (next === this.state) return;
    if (this.state === "idle" && next === "thinking" && !this.reducedMotion) this.motion.wake();
    this.state = next;
    if (next === "listening") this.nextListenNodAt = this.elapsed + randomBetween(2, 5);
  }

  setEmotion(emotion, { immediate = false } = {}) {
    if (!AVATAR_EMOTIONS.includes(emotion)) return;
    if (emotion === "neutral" && !immediate && this.elapsed < this.emotionHoldUntil) {
      this.emotionReleaseAt = this.emotionHoldUntil;
      return;
    }
    this.emotionHoldUntil = emotion === "neutral" ? 0 : this.elapsed + AVATAR_EMOTION_HOLD_SECONDS;
    this.emotionReleaseAt = null;
    this.emotion = emotion;
  }

  // The lips follow loudness only; the viseme classes are for the VRM model.
  setViseme(_viseme, _weight = 0, rms = 0) { this.rms = Math.max(0, Number(rms) || 0); }

  setSearching(searching) { this.searching = Boolean(searching); }
  noteUserSpeech() { this.userSpeakingUntil = this.elapsed + USER_SPEECH_LINGER_SECONDS; }

  /** x and y are -1..1 from her face towards the pointer. */
  setAim(x, y) {
    this.aim = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
    this.aimUntil = this.elapsed + LunaMotionConfig.AIM_LINGER_MS / 1000;
  }

  tap() {
    this.shyUntil = this.elapsed + LunaMotionConfig.SHY_LINGER_MS / 1000;
    if (!this.reducedMotion) this.motion.tap();
  }

  playGesture(name) {
    if (this.reducedMotion) return;
    this.gesture = { name, time: 0 };
  }

  finishTurn() {}
  resetAnimation() { this.reset(); }
  finishSpeech() { this.reset({ preserveEmotion: true }); }

  /** True while something is moving fast enough to deserve the full frame rate. */
  needsFrame() {
    return this.elapsed < this.aimUntil || this.elapsed < this.shyUntil || Boolean(this.gesture) ||
      this.layers.fade < 1 || this.motion.blinkAmount > 0;
  }

  update(deltaTime, isSpeaking = false) {
    const dt = clamp(deltaTime, 0, 0.1);
    this.elapsed += dt;
    if (this.emotionReleaseAt !== null) {
      if (isSpeaking) this.emotionReleaseAt = Math.max(this.emotionReleaseAt, this.elapsed + 1.8);
      else if (this.elapsed >= this.emotionReleaseAt) this.setEmotion("neutral", { immediate: true });
    }
    const listening = this.state === "listening" && !isSpeaking && this.elapsed < this.userSpeakingUntil;
    if (this.gesture) {
      this.gesture.time += dt;
      if (getGestureMotion(this.gesture.name, this.gesture.time).done) this.gesture = null;
    }
    if (listening && !this.reducedMotion && !this.gesture && this.elapsed >= this.nextListenNodAt) {
      this.gesture = { name: "listen_nod", time: 0 };
      this.nextListenNodAt = this.elapsed + randomBetween(4, 9);
    }
    const level = isSpeaking ? this.lip.next(this.rms, dt) : 0;
    if (!isSpeaking) this.lip.reset();
    this.mouthShape = isSpeaking ? lipShape(level, this.mouthShape) : 0;
    const face = selectFace({
      emotion: this.emotion, shy: this.elapsed < this.shyUntil, searching: this.searching, listening, speaking: isSpeaking,
    });
    this.motion.step(dt, this.elapsed * 1000, {
      listening,
      thinking: this.searching || this.state === "thinking",
      speaking: isSpeaking,
      level,
      aiming: !this.reducedMotion && this.elapsed < this.aimUntil,
      aimX: this.aim.x,
      aimY: this.aim.y,
    });
    // Only a calm, silent, neutral face looks around.
    const idleGaze = !this.reducedMotion && !isSpeaking && !listening && !this.searching && face === "neutral" &&
      (this.state === "idle" || this.state === "listening");
    this.layers.step(dt, face, Math.min(this.mouthShape, mouthLimit(face)), this.motion.gazeDir(idleGaze));
    this.blink = this.reducedMotion ? 0 : this.motion.blinkAmount;
    this.compose();
    this.render();
  }

  /** Layers the face sprites into the texture; skipped while nothing visible changed. */
  compose() {
    if (!this.loaded) return;
    const layers = this.layers;
    const q = (value) => Math.round(value * 255);
    const key = [layers.cur, layers.prev, q(layers.fade), q(layers.mouth), q(layers.look), layers.lookDir, q(this.blink)].join();
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    this.textureDirty = true;
    const context = this.paint;
    context.clearRect(0, 0, W, H);
    const over = (name, alpha) => {
      context.globalCompositeOperation = "source-over";
      context.globalAlpha = alpha;
      context.drawImage(this.sprites.get(name), 0, 0);
    };
    // previous * (1 - t) + current * t. Stacking a half-transparent copy would thicken the soft hair edges.
    const mix = (name, alpha) => {
      context.globalCompositeOperation = "destination-out";
      context.globalAlpha = alpha;
      context.fillStyle = "#000";
      context.fillRect(0, 0, W, H);
      context.globalCompositeOperation = "lighter";
      context.drawImage(this.sprites.get(name), 0, 0);
    };
    if (layers.fade < 1) {
      over(`${layers.prev}_closed`, 1);
      mix(`${layers.cur}_closed`, layers.crossfade);
    } else over(`${layers.cur}_closed`, 1);
    if (layers.look > 0.003) mix(layers.lookDir < 0 ? "neutral_look_left" : "neutral_look_right", layers.look);
    if (this.blink > 0.003) mix(`${layers.cur}_blink`, this.blink);
    // Draw the lower level opaque so the closed lips cannot bleed through.
    const lower = Math.floor(layers.mouth);
    const fraction = layers.mouth - lower;
    if (lower) over(selectMouth(layers.cur, lower), 1);
    if (fraction > 0.003) over(selectMouth(layers.cur, lower + 1), fraction);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }

  initGl() {
    const gl = this.gl;
    const shader = (type, source) => {
      const result = gl.createShader(type);
      gl.shaderSource(result, source);
      gl.compileShader(result);
      return result;
    };
    const program = gl.createProgram();
    const shaders = [
      shader(gl.VERTEX_SHADER, "attribute vec2 p;attribute vec2 u;varying vec2 v;void main(){v=u;gl_Position=vec4(p,0.,1.);}"),
      shader(gl.FRAGMENT_SHADER, "precision mediump float;uniform sampler2D s;varying vec2 v;void main(){gl_FragColor=texture2D(s,v);}"),
    ];
    for (const item of shaders) gl.attachShader(program, item);
    gl.linkProgram(program);
    for (const item of shaders) gl.deleteShader(item);
    this.program = program;
    this.positionLocation = gl.getAttribLocation(program, "p");
    this.uvLocation = gl.getAttribLocation(program, "u");
    const uv = this.mesh.rest.map((value, i) => value / (i % 2 ? H : W));
    const indices = this.mesh.indices();
    this.indexCount = indices.length;
    this.uvBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    this.indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.positionBuffer = gl.createBuffer();
    this.glTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.textureDirty = true;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const width = Math.round(Math.max(1, rect.width || 500) * dpr);
    const height = Math.round(Math.max(1, rect.height || 600) * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.render();
  }

  render() {
    if (!this.loaded) return;
    const { width, height } = this.canvas;
    const scale = Math.min(width / W, height / H) * 0.98;
    const left = (width - W * scale) / 2;
    const top = (height - H * scale) / 2;
    if (!this.gl) {
      this.context.clearRect(0, 0, width, height);
      this.context.drawImage(this.texture, left, top, W * scale, H * scale);
      return;
    }
    if (!this.program) return;
    const gl = this.gl;
    if (this.reducedMotion) this.moved.set(this.mesh.rest);
    else this.mesh.deform(this.gestureMotion(), this.moved);
    for (let i = 0; i < this.moved.length; i += 2) {
      this.clip[i] = (left + this.moved[i] * scale) / width * 2 - 1;
      this.clip[i + 1] = 1 - (top + this.moved[i + 1] * scale) / height * 2;
    }
    // A controller that replaces this one shares the canvas context, so bind everything on each draw.
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.enableVertexAttribArray(this.uvLocation);
    gl.vertexAttribPointer(this.uvLocation, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.clip, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.positionLocation);
    gl.vertexAttribPointer(this.positionLocation, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    if (this.textureDirty) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.texture);
      this.textureDirty = false;
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
  }

  gestureMotion() {
    if (!this.gesture) return this.motion;
    const { nod, lean } = getGestureMotion(this.gesture.name, this.gesture.time);
    const { rotDeg, txPx, tyPx, lookX, lookY, hairExtraDeg, hairXPx, breath, breathLiftPx, shiftXPx } = this.motion;
    return {
      rotDeg: rotDeg + lean * GESTURE_LEAN_TO_DEG,
      tyPx: tyPx + nod * GESTURE_NOD_SCALE,
      txPx, lookX, lookY, hairExtraDeg, hairXPx, breath, breathLiftPx, shiftXPx,
    };
  }

  reset({ preserveEmotion = false } = {}) {
    this.state = DEFAULT_STATE;
    if (preserveEmotion && this.emotion !== "neutral") {
      this.emotionHoldUntil = Math.max(this.emotionHoldUntil, this.elapsed + AVATAR_EMOTION_HOLD_SECONDS);
      this.emotionReleaseAt = Math.max(this.emotionReleaseAt ?? 0, this.emotionHoldUntil);
    } else {
      this.setEmotion("neutral", { immediate: true });
    }
    this.rms = 0;
    this.mouthShape = 0;
    this.lip.reset();
    this.gesture = null;
  }

  dispose() {
    this.loadToken = (this.loadToken || 0) + 1;
    this.resizeObserver?.disconnect();
    this.motionMedia?.removeEventListener?.("change", this.motionListener);
    this.canvas.removeEventListener("webglcontextlost", this.contextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.contextRestored);
    if (this.gl && this.program) {
      this.gl.deleteProgram(this.program);
      this.gl.deleteTexture(this.glTexture);
      for (const buffer of [this.uvBuffer, this.indexBuffer, this.positionBuffer]) this.gl.deleteBuffer(buffer);
      this.program = null;
    }
    this.sprites = new Map();
    this.loaded = false;
  }
}

function createCanvas(width, height) {
  const canvas = globalThis.OffscreenCanvas ? new OffscreenCanvas(width, height) : document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function loadImage(src) {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  await image.decode();
  return image;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}
