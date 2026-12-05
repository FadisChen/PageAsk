import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const root = resolve(repoRoot, "ipad");

export default defineConfig({
  root,
  base: "./",
  publicDir: resolve(root, "public"),
  server: { fs: { allow: [repoRoot] } },
  build: {
    outDir: resolve(root, "dist"),
    emptyOutDir: true,
    assetsInlineLimit: (filePath) => filePath.endsWith("audio-capture-worklet.js") ? false : undefined,
    target: "es2022",
    rollupOptions: {
      input: { index: resolve(root, "index.html") },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
