// Feature detection only; never branch on user agent or version numbers.
export function detectCapabilities(env = globalThis) {
  const nav = env.navigator || {};
  const standaloneQuery = typeof env.matchMedia === "function"
    ? Boolean(env.matchMedia("(display-mode: standalone)")?.matches)
    : false;
  return {
    displayMedia: typeof nav.mediaDevices?.getDisplayMedia === "function",
    wakeLock: Boolean(nav.wakeLock && typeof nav.wakeLock.request === "function"),
    clipboardRead: typeof nav.clipboard?.readText === "function",
    share: typeof nav.share === "function",
    standalone: nav.standalone === true || standaloneQuery,
  };
}
