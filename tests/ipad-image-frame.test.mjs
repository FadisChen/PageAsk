import test from "node:test";
import assert from "node:assert/strict";
import { fitImageSize, imageFileToJpegBytes } from "../ipad/image-frame.js";

test("long edge is scaled to 1024 without distortion and never enlarged", () => {
  assert.deepEqual(fitImageSize(2048, 1536), { width: 1024, height: 768 });
  assert.deepEqual(fitImageSize(1536, 2048), { width: 768, height: 1024 });
  assert.deepEqual(fitImageSize(4032, 3024), { width: 1024, height: 768 });
  assert.deepEqual(fitImageSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitImageSize(1024, 1024), { width: 1024, height: 1024 });
  assert.deepEqual(fitImageSize(10000, 3), { width: 1024, height: 1 });
  assert.throws(() => fitImageSize(0, 100), /尺寸/);
});

test("images are drawn on a white canvas at the fitted size and encoded as JPEG 0.8", async () => {
  const calls = [];
  const canvas = {
    getContext: () => ({
      fillRect: (...args) => calls.push(["fillRect", ...args]),
      drawImage: (_image, ...args) => calls.push(["drawImage", ...args]),
      set fillStyle(value) { calls.push(["fillStyle", value]); },
    }),
    convertToBlob: async (options) => {
      calls.push(["convertToBlob", options]);
      return new Blob([new Uint8Array([0xff, 0xd8, 0xff])]);
    },
  };
  const bytes = await imageFileToJpegBytes({ type: "image/png", size: 10 }, {
    loadImage: async () => ({ naturalWidth: 3000, naturalHeight: 2000 }),
    createCanvas: (width, height) => { calls.push(["createCanvas", width, height]); return canvas; },
  });
  assert.deepEqual([...bytes], [0xff, 0xd8, 0xff]);
  assert.deepEqual(calls[0], ["createCanvas", 1024, 683]);
  assert.deepEqual(calls.find((call) => call[0] === "drawImage"), ["drawImage", 0, 0, 1024, 683]);
  assert.deepEqual(calls.find((call) => call[0] === "convertToBlob")[1], { type: "image/jpeg", quality: 0.8 });
});

test("non-image and oversized files are rejected before decoding", async () => {
  const never = async () => { throw new Error("should not decode"); };
  await assert.rejects(imageFileToJpegBytes({ type: "application/pdf", size: 1 }, { loadImage: never }), /圖片檔/);
  await assert.rejects(imageFileToJpegBytes({ type: "image/jpeg", size: 31 * 1024 * 1024 }, { loadImage: never }), /太大/);
});
