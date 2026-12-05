import { fitFrame } from "../js/screen-share.js";

export const IMAGE_MAX_EDGE = 1024;
export const IMAGE_JPEG_QUALITY = 0.8;
export const MAX_IMAGE_FILE_BYTES = 30 * 1024 * 1024;

// 長邊縮到 maxEdge 以內，不放大。
export function fitImageSize(width, height, maxEdge = IMAGE_MAX_EDGE) {
  if (!(width > 0) || !(height > 0)) throw new Error("圖片尺寸無效。");
  return fitFrame(width, height, maxEdge);
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("無法讀取這張圖片。")); };
    image.src = url;
  });
}

function createDrawingCanvas(width, height) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function canvasToJpegBlob(canvas, quality) {
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("無法轉換圖片。"))), "image/jpeg", quality);
  });
}

// 圖片檔 → 長邊 ≤ 1024 的 JPEG bytes（透明背景會填白），可直接交給 LiveSession.sendVideoFrame。
export async function imageFileToJpegBytes(file, {
  maxEdge = IMAGE_MAX_EDGE,
  quality = IMAGE_JPEG_QUALITY,
  loadImage = loadImageElement,
  createCanvas = createDrawingCanvas,
} = {}) {
  if (!file || !String(file.type || "").startsWith("image/")) throw new Error("請選擇圖片檔。");
  if (file.size > MAX_IMAGE_FILE_BYTES) throw new Error("圖片檔案太大（上限 30 MB）。");
  const image = await loadImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const { width, height } = fitImageSize(sourceWidth, sourceHeight, maxEdge);
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  image.close?.();
  const blob = await canvasToJpegBlob(canvas, quality);
  return new Uint8Array(await blob.arrayBuffer());
}
