// One-off generator: node ipad/scripts/make-icons.mjs
// Crops Luna's face from avatars/luna/neutral_closed.webp onto a solid background with Playwright.
// The PNG output in ipad/public/icons is committed; the build never regenerates it.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Playwright is not an npm dependency of this repo; createRequire also honours NODE_PATH.
const { chromium } = createRequire(import.meta.url)("playwright");

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const outDir = resolve(root, "ipad/public/icons");
const BACKGROUND = "#f3eddf";
// Face crop inside the 400x504 source image.
const FACE = { x: 70, y: 20, size: 260 };

const icons = [
  { file: "apple-touch-icon-180.png", size: 180, scale: 1 },
  { file: "icon-192.png", size: 192, scale: 1 },
  { file: "icon-512.png", size: 512, scale: 1 },
  // Maskable icons keep the subject inside the central 80% safe zone.
  { file: "icon-maskable-512.png", size: 512, scale: 0.78 },
];

const source = (await readFile(resolve(root, "avatars/luna/neutral_closed.webp"))).toString("base64");
const browser = await chromium.launch();
try {
  await mkdir(outDir, { recursive: true });
  for (const icon of icons) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    const face = icon.size * icon.scale;
    const zoom = face / FACE.size;
    await page.setContent(`<!doctype html><style>
      html,body{margin:0;width:${icon.size}px;height:${icon.size}px;background:${BACKGROUND};overflow:hidden}
      .face{position:absolute;left:${(icon.size - face) / 2}px;top:${(icon.size - face) / 2}px;
        width:${face}px;height:${face}px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 80%,transparent);mask-image:linear-gradient(#000 80%,transparent)}
      img{position:absolute;left:${-FACE.x * zoom}px;top:${-FACE.y * zoom}px;width:${400 * zoom}px;height:${504 * zoom}px}
    </style><div class="face"><img src="data:image/webp;base64,${source}"></div>`);
    await page.waitForFunction(() => document.querySelector("img").complete);
    await writeFile(resolve(outDir, icon.file), await page.screenshot({ type: "png" }));
    await page.close();
  }
} finally {
  await browser.close();
}
