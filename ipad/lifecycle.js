// 前景／背景切換：Wake Lock、逐字稿草稿、回到前景時通知 app 恢復音訊與連線。
export const DRAFT_KEY = "pageAskTranscriptDraft";
export const DRAFT_INTERVAL_MS = 30000;
const DRAFT_VERSION = 1;

// 只有逐字稿有內容時才需要草稿。
export function buildTranscriptDraft({ mode, sourceTitle = "", startedAt, lines, now = Date.now() } = {}) {
  const cleaned = cleanDraftLines(lines);
  if (!cleaned.length) return null;
  return {
    version: DRAFT_VERSION,
    mode: mode === "companion" ? "companion" : "reading",
    source: { title: String(sourceTitle || "").slice(0, 240) },
    startedAt: Number.isFinite(startedAt) ? startedAt : now,
    savedAt: now,
    lines: cleaned,
  };
}

export function parseTranscriptDraft(value) {
  if (!value || typeof value !== "object" || value.version !== DRAFT_VERSION) return null;
  const lines = cleanDraftLines(value.lines);
  if (!lines.length) return null;
  const savedAt = Number.isFinite(value.savedAt) ? value.savedAt : Date.now();
  return {
    version: DRAFT_VERSION,
    mode: value.mode === "companion" ? "companion" : "reading",
    source: { title: String(value.source?.title || "").slice(0, 240) },
    startedAt: Number.isFinite(value.startedAt) ? value.startedAt : savedAt,
    savedAt,
    lines,
  };
}

// 給 createHistoryEntry 使用的參數。
export function draftToHistoryInput(draft) {
  return {
    mode: draft.mode,
    sources: draft.mode === "reading" && draft.source.title ? [{ title: draft.source.title }] : [],
    transcript: draft.lines.map((line) => ({ ...line })),
    startedAt: draft.startedAt,
    endedAt: draft.savedAt,
  };
}

function cleanDraftLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((line) => line && (line.role === "user" || line.role === "model") && typeof line.text === "string" && line.text.trim())
    .map((line) => ({ role: line.role, text: line.text }));
}

export function createDraftStore(backend) {
  return {
    async save(draft) {
      if (draft) await backend.set("local", DRAFT_KEY, draft);
    },
    async load() {
      return parseTranscriptDraft(await backend.get("local", DRAFT_KEY));
    },
    async clear() {
      await backend.remove("local", DRAFT_KEY);
    },
  };
}

export function createLifecycle({
  onHidden,
  onVisible,
  onDraftTick,
  getWakeLockWanted = () => true,
  draftIntervalMs = DRAFT_INTERVAL_MS,
  env = globalThis,
  now = () => Date.now(),
} = {}) {
  const doc = env.document;
  let conversationActive = false;
  let sentinel = null;
  let requesting = false;
  let draftTimer = null;
  let hiddenAt = null;
  let disposed = false;

  const isVisible = () => doc?.visibilityState !== "hidden";

  async function releaseWakeLock() {
    const current = sentinel;
    sentinel = null;
    try { await current?.release?.(); } catch { /* 已經被系統釋放。 */ }
  }

  async function syncWakeLock() {
    if (disposed) return;
    const wanted = conversationActive && Boolean(getWakeLockWanted());
    if (!wanted) return releaseWakeLock();
    // 頁面隱藏時系統會自動釋放，回到前景才能重新申請。
    if (!isVisible() || sentinel || requesting) return;
    const wakeLock = env.navigator?.wakeLock;
    if (typeof wakeLock?.request !== "function") return;
    requesting = true;
    try {
      const lock = await wakeLock.request("screen");
      if (disposed || !conversationActive || !getWakeLockWanted()) {
        await lock.release?.();
        return;
      }
      sentinel = lock;
      lock.addEventListener?.("release", () => { if (sentinel === lock) sentinel = null; });
    } catch {
      // 低電量模式或不支援：靜默略過。
    } finally {
      requesting = false;
    }
  }

  function startDraftTimer() {
    stopDraftTimer();
    if (typeof onDraftTick === "function") draftTimer = setInterval(() => onDraftTick(), draftIntervalMs);
  }

  function stopDraftTimer() {
    clearInterval(draftTimer);
    draftTimer = null;
  }

  function handleHidden() {
    if (hiddenAt === null) hiddenAt = now();
    onHidden?.();
  }

  function handleVisible() {
    const hiddenMs = hiddenAt === null ? 0 : Math.max(0, now() - hiddenAt);
    hiddenAt = null;
    void syncWakeLock();
    onVisible?.({ hiddenMs });
  }

  const onVisibilityChange = () => { if (isVisible()) handleVisible(); else handleHidden(); };
  const onPageHide = () => handleHidden();
  const onPageShow = (event) => { if (event?.persisted && isVisible()) handleVisible(); };

  doc?.addEventListener?.("visibilitychange", onVisibilityChange);
  env.addEventListener?.("pagehide", onPageHide);
  env.addEventListener?.("pageshow", onPageShow);

  return {
    setConversationActive(value) {
      conversationActive = Boolean(value);
      if (conversationActive) startDraftTimer();
      else stopDraftTimer();
      return syncWakeLock();
    },
    // keepAwake 設定改變時呼叫。
    refresh: syncWakeLock,
    get wakeLockHeld() { return sentinel !== null; },
    dispose() {
      disposed = true;
      stopDraftTimer();
      doc?.removeEventListener?.("visibilitychange", onVisibilityChange);
      env.removeEventListener?.("pagehide", onPageHide);
      env.removeEventListener?.("pageshow", onPageShow);
      return releaseWakeLock();
    },
  };
}
