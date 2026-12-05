const FRAME_INTERVAL_MS = 1000;
const MAX_FRAME_EDGE = 1024;
const JPEG_QUALITY = 0.7;
// 畫面沒有明顯變化就不送，避免模型對同一畫面反覆生成；心跳讓模型仍持續看得到目前畫面。
const THUMB_WIDTH = 32;
const THUMB_HEIGHT = 18;
const CHANGE_THRESHOLD = 3;
const HEARTBEAT_MS = 10000;

export function createScreenSource(callbacks) {
  return new VideoFrameSource(() => {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("此瀏覽器不支援畫面分享。");
    return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
  }, callbacks);
}

// facingMode: "user"（前鏡頭，預設）或 "environment"（後鏡頭）。
export function createCameraSource(callbacks, { facingMode = "user" } = {}) {
  return new VideoFrameSource(() => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("此瀏覽器不支援鏡頭擷取。");
    return navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode },
      audio: false,
    });
  }, callbacks);
}

export class VideoFrameSource {
  // onFrame 回傳 false 代表影格沒送出（例如尚未連線），下一次會再試。
  constructor(acquire, { onFrame, onEnded } = {}) {
    this.acquire = acquire;
    this.onFrame = onFrame;
    this.onEnded = onEnded;
    this.stream = null;
    this.video = null;
    this.timer = null;
    this.capturing = false;
    this.stopped = false;
    this.lastThumb = null;
    this.lastSentAt = 0;
  }

  async start() {
    if (this.stream) return;
    this.stopped = false;
    const stream = await this.acquire();
    // 使用者可能在權限提示或選擇器開著時就改用別的來源。
    if (this.stopped) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const [track] = stream.getVideoTracks();
    track?.addEventListener("ended", () => {
      if (this.stream !== stream) return;
      this.stop();
      this.onEnded?.();
    }, { once: true });
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    this.stream = stream;
    this.video = video;
    await video.play();
    if (this.stream !== stream) return;
    void this.captureFrame();
    this.timer = setInterval(() => void this.captureFrame(), FRAME_INTERVAL_MS);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    this.lastThumb = null;
    this.lastSentAt = 0;
  }

  async captureFrame() {
    const { video } = this;
    if (this.capturing || !video?.videoWidth || !video.videoHeight) return;
    this.capturing = true;
    try {
      const thumb = grayThumbnail(video);
      const now = Date.now();
      const diff = frameDifference(this.lastThumb, thumb);
      if (!shouldSendFrame({ diff, sinceLastSentMs: now - this.lastSentAt })) return;
      const { width, height } = fitFrame(video.videoWidth, video.videoHeight, MAX_FRAME_EDGE);
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d").drawImage(video, 0, 0, width, height);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: JPEG_QUALITY });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (this.video !== video || this.onFrame?.(bytes) === false) return;
      this.lastThumb = thumb;
      this.lastSentAt = now;
    } finally {
      this.capturing = false;
    }
  }
}

function grayThumbnail(video) {
  const context = new OffscreenCanvas(THUMB_WIDTH, THUMB_HEIGHT).getContext("2d", { willReadFrequently: true });
  context.imageSmoothingQuality = "high";
  context.drawImage(video, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  const { data } = context.getImageData(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  const gray = new Uint8Array(THUMB_WIDTH * THUMB_HEIGHT);
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = Math.round(data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);
  }
  return gray;
}

// 兩張灰階縮圖的平均絕對差（0–255）；沒有比較基準時視為完全不同。
export function frameDifference(previous, next) {
  if (!previous || previous.length !== next.length) return Infinity;
  let total = 0;
  for (let i = 0; i < next.length; i += 1) total += Math.abs(next[i] - previous[i]);
  return total / next.length;
}

export function shouldSendFrame({ diff, sinceLastSentMs }) {
  return diff >= CHANGE_THRESHOLD || sinceLastSentMs >= HEARTBEAT_MS;
}

export function fitFrame(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
