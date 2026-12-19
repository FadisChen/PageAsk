import test, { before } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, readdir, readFile } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const dist = resolve("ipad/dist");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

before(async () => {
  await run(npm, ["run", "build:ipad"], { shell: process.platform === "win32", maxBuffer: 16 * 1024 * 1024 });
}, { timeout: 120000 });

async function listFiles(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await listFiles(target));
    else output.push(target);
  }
  return output;
}

const exists = (file) => access(file).then(() => true, () => false);

test("ipad build has a valid index.html and web manifest", async () => {
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /rel="apple-touch-icon" href="icons\/apple-touch-icon-180\.png"/);
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /viewport-fit=cover/);
  assert.doesNotMatch(html, /(?:src|href)="\/(?!\/)/);

  const manifest = JSON.parse(await readFile(resolve(dist, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "PageAsk");
  assert.equal(manifest.lang, "zh-Hant-TW");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable"));
  for (const icon of manifest.icons) assert.ok(await exists(resolve(dist, icon.src)), icon.src);
});

test("ipad bundles exclude three.js, VRM and chrome.* calls", async () => {
  const files = await listFiles(dist);
  const bundles = files.filter((file) => file.includes(`${sep}assets${sep}`) && file.endsWith(".js"));
  assert.ok(bundles.length > 0);
  for (const file of bundles) {
    const code = await readFile(file, "utf8");
    assert.doesNotMatch(code, /VRMLoaderPlugin|@pixiv\/three-vrm|from\s*["']three["']/, file);
    assert.doesNotMatch(code, /\bchrome\./, file);
  }
  assert.ok(!files.some((file) => file.endsWith(".vrm")));
});

test("ipad build ships Luna and pdf.js but not the VRM avatar", async () => {
  assert.equal(await exists(resolve(dist, "avatars/sha.vrm")), false);
  assert.equal(await exists(resolve(dist, "avatars/luna/neutral_closed.webp")), true);
  assert.equal(await exists(resolve(dist, "avatars/luna/SOURCE.md")), false);
  assert.equal(await exists(resolve(dist, "vendor/pdf.min.js")), true);
  assert.equal(await exists(resolve(dist, "vendor/pdf.worker.min.js")), true);
});

test("service worker precaches the shell and every built file", async () => {
  const worker = await readFile(resolve(dist, "sw.js"), "utf8");
  const precache = JSON.parse(worker.match(/const PRECACHE = (\[[\s\S]*?\]);/)[1]);
  assert.match(worker, /const CACHE_NAME = "pageask-ipad-[0-9a-f]{12}";/);
  assert.ok(precache.includes("./"));
  assert.ok(precache.includes("./index.html"));
  assert.ok(precache.includes("./manifest.webmanifest"));
  assert.ok(precache.includes("./avatars/luna/neutral_closed.webp"));
  const files = (await listFiles(dist)).map((file) => `./${relative(dist, file).split(sep).join("/")}`);
  for (const file of files.filter((name) => name !== "./sw.js")) {
    assert.ok(precache.includes(file), `precache is missing ${file}`);
  }
  assert.ok(!precache.includes("./sw.js"));
  assert.ok(files.some((file) => /^\.\/assets\/.*\.js$/.test(file)));
  assert.doesNotMatch(worker, /__CACHE_NAME__|__PRECACHE__/);
});

test("ipad app shell has the Luna-only markup and no extension-only controls", async () => {
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  assert.match(html, /<script src="vendor\/pdf\.min\.js"><\/script>/);
  assert.match(html, /rel="stylesheet"[^>]*href="[^"]*\.css"/);
  for (const id of ["pasteSourceButton", "urlSourceButton", "uploadButton", "clearSourceButton", "sourceMenuButton", "sourceMenuList", "cameraFlipButton", "screenshotButton", "screenShareButton", "settingsKeepAwake"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  for (const id of ["avatarCanvas", "settingsTrueManMode", "enableBrowserToolsButton", "pickBlockButton", "pageButton", "toolConfirmation"]) {
    assert.doesNotMatch(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /user-scalable|viewport-fit=cover/);
});

test("ipad bundle ships the app code but none of the extension-only modules", async () => {
  const files = await listFiles(dist);
  const bundles = files.filter((file) => file.includes(`${sep}assets${sep}`) && file.endsWith(".js"));
  const code = (await Promise.all(bundles.map((file) => readFile(file, "utf8")))).join("\n");
  assert.match(code, /avatars\/luna\//);
  assert.match(code, /pageAskTranscriptDraft/);
  assert.match(code, /serviceWorker/);
  assert.doesNotMatch(code, /EXECUTE_BROWSER_TOOL|BLOCK_PICK_CANCELLED|sha\.vrm|chrome:\/\/settings/);
});
