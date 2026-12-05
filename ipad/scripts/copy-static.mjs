import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const dist = resolve(repoRoot, "ipad/dist");
const IMAGE_FILE = /\.(webp|png|jpe?g|gif|svg)$/i;

// Luna sprites only (never avatars/sha.vrm), skipping non-image files such as SOURCE.md.
const lunaSource = resolve(repoRoot, "avatars/luna");
await mkdir(resolve(dist, "avatars/luna"), { recursive: true });
await cp(lunaSource, resolve(dist, "avatars/luna"), {
  recursive: true,
  filter: (source) => source === lunaSource || IMAGE_FILE.test(source),
});

await mkdir(resolve(dist, "vendor"), { recursive: true });
for (const file of ["pdf.min.js", "pdf.worker.min.js"]) {
  await cp(resolve(repoRoot, "vendor", file), resolve(dist, "vendor", file));
}

async function listFiles(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = resolve(directory, entry.name);
    if (entry.isDirectory()) output.push(...await listFiles(target));
    else output.push(target);
  }
  return output;
}

const files = (await listFiles(dist))
  .map((file) => relative(dist, file).split(sep).join("/"))
  .filter((file) => file !== "sw.js")
  .sort();

const hash = createHash("sha256");
for (const file of files) {
  hash.update(file);
  hash.update(await readFile(resolve(dist, file)));
}
const cacheName = `pageask-ipad-${hash.digest("hex").slice(0, 12)}`;
// "./" covers the navigation to the app root; every file is listed relative to the service worker.
const precache = ["./", ...files.map((file) => `./${file}`)];

const template = await readFile(resolve(repoRoot, "ipad/sw.template.js"), "utf8");
const worker = template
  .replace("__CACHE_NAME__", cacheName)
  .replace("__PRECACHE__", JSON.stringify(precache, null, 2));
await writeFile(resolve(dist, "sw.js"), worker, "utf8");
console.log(`ipad: ${precache.length} files precached as ${cacheName}`);
