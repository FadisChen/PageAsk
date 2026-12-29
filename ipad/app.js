import { BrowserAudioEngine } from "../js/audio.js";
import { AvatarStateMachine } from "../js/avatar/state-machine.js";
import { LipSyncAnalyzer } from "../js/avatar/lip-sync.js";
import { TrueManAvatarController } from "../js/avatar/true-man-avatar-controller.js";
import {
  AUXILIARY_MODEL,
  DEFAULT_COMPANION_SYSTEM_PROMPT,
  DEFAULT_LIVE_MODEL,
  SOURCE_TOKEN_WARNING_TOKENS,
  VOICES,
} from "../js/constants.js";
import { describeRepeatedReply, GuardedLiveSession } from "../js/duplicate-reply.js";
import { parseSourceFile } from "../js/file-parser.js";
import { setupSourceMenu } from "../js/source-menu.js";
import {
  buildCompanionSystemInstruction,
  buildSystemInstruction,
  checkRequiredModels,
  checkTavilyKey,
  friendlyApiError,
  probeLiveModel,
  runWebSearch,
  WEB_SEARCH_FUNCTION_DECLARATION,
} from "../js/gemini.js";
import {
  addHistoryEntry,
  createHistoryEntry,
  deriveHistoryTitle,
  exportHistoryListToMarkdown,
  excerpt,
  exportHistoryToMarkdown,
  matchesHistorySearch,
} from "../js/history.js";
import { fitMemoriesToBudget, processCompanionMemory } from "../js/memory.js";
import { detectCapabilities } from "../js/platform/capabilities.js";
import { createIndexedDbBackend, createMemoryBackend } from "../js/platform/storage-backends.js";
import { createCameraSource, createScreenSource } from "../js/screen-share.js";
import { createActiveSource, estimateSourceTokens } from "../js/source.js";
import {
  cleanModelId,
  createMemory,
  clearSource,
  estimateTokens,
  loadHistory,
  loadMemories,
  loadSource,
  saveHistory,
  saveMemories,
  saveSource,
  setStorageBackend,
  updateMemory,
} from "../js/storage.js";
import {
  FIND_PLACE_TOOL_NAME,
  buildFindPlaceDeclaration,
  buildFindPlaceRules,
  checkMapsKey,
  getCurrentLocation,
  runPlaceSearch,
} from "../js/places.js";
import { mergePartial } from "../js/transcript.js";
import { buildMindmapDeclaration, buildMindmapRules, MINDMAP_TOOL_NAME } from "../js/mindmap.js";
import { createMindmapPanel, createMindmapToolHandlers } from "../js/mindmap-panel.js";
import { describeCorsError, isLikelyCorsError, withCorsMessage } from "./cors.js";
import { imageFileToJpegBytes } from "./image-frame.js";
import { buildTranscriptDraft, createDraftStore, createLifecycle, draftToHistoryInput } from "./lifecycle.js";
import { backupFilename, createBackup, downloadBackup, mergeImportedSettings, parseBackup } from "./backup.js";
import { cleanIpadSettings, loadAppSettings, saveAppSettings } from "./settings.js";
import { parseClipboardSource } from "./source-bridge.js";
import { fetchUrlSource } from "./url-source.js";

if (globalThis.pdfjsLib?.GlobalWorkerOptions) {
  globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", document.baseURI).href;
}

const capabilities = detectCapabilities();
const SCREENSHOT_PROMPT = "（使用者上傳了一張截圖，請依照畫面內容回應。）";

// 儲存：IndexedDB；不可用時退回記憶體並顯示警告。
let storageBackend;
let storagePersistent = true;
try {
  storageBackend = await createIndexedDbBackend();
} catch {
  storageBackend = createMemoryBackend();
  storagePersistent = false;
}
setStorageBackend(storageBackend);
const draftStore = createDraftStore(storageBackend);

export class TranscriptCollector {
  constructor() {
    this.lines = [];
    this.userBuffer = "";
    this.modelBuffer = "";
  }

  onUser(text) {
    this.flushModel();
    this.userBuffer = mergePartial(this.userBuffer, text);
  }

  onModel(text) {
    this.flushUser();
    this.modelBuffer = mergePartial(this.modelBuffer, text);
  }

  onInterrupted() { this.flushModel(); }
  onTurnComplete() { this.flushUser(); this.flushModel(); }

  addCommitted(role, text) {
    this.flushUser();
    this.flushModel();
    this.lines.push({ role, text });
  }

  flushUser() {
    if (this.userBuffer.trim()) this.lines.push({ role: "user", text: this.userBuffer.trim() });
    this.userBuffer = "";
  }

  flushModel() {
    if (this.modelBuffer.trim()) this.lines.push({ role: "model", text: this.modelBuffer.trim() });
    this.modelBuffer = "";
  }

  preview() {
    const output = [...this.lines];
    if (this.userBuffer.trim()) output.push({ role: "user", text: this.userBuffer.trim() });
    if (this.modelBuffer.trim()) output.push({ role: "model", text: this.modelBuffer.trim() });
    return output;
  }

  snapshot() {
    this.onTurnComplete();
    return this.lines.map((line) => ({ ...line }));
  }
}

const elements = Object.fromEntries([
  "settingsButton", "historyButton", "mindmapButton", "sourceMindmapButton", "transcriptMindmapButton", "readingModeButton", "companionModeButton",
  "sourceSection", "sourceState", "sourceCard", "sourceKind", "sourceTitle", "sourcePreview",
  "sourceLink", "sourceWarning", "pasteSourceButton", "urlSourceButton", "uploadButton", "fileInput", "clearSourceButton",
  "sourceActions", "sourceMenuButton", "sourceMenuList",
  "pasteDialog", "pasteForm", "pasteTextarea", "pasteCloseButton", "pasteCancelButton", "pasteApplyButton",
  "urlDialog", "urlForm", "urlInput", "urlStatus", "urlCloseButton", "urlCancelButton", "urlApplyButton",
  "backupSection", "backupActions", "exportBackupButton", "exportBackupKeysButton", "importBackupButton", "backupFileInput",
  "previewDialog", "previewCloseButton", "previewKind", "previewTitle", "previewStats", "previewText", "previewLink", "previewWarning",
  "previewCancelButton", "previewApplyButton",
  "storageWarningBar", "recoveryBar", "recoverSaveButton", "recoverDiscardButton", "updateBar", "reloadButton",
  "conversationHeading", "connectionPill", "connectionText", "voiceStage", "levelBar", "trueManAvatarCanvas", "avatarFallback",
  "sourceDetailsButton", "sourceSummaryTitle", "sourceDialog", "sourceCloseButton",
  "captionText", "transcriptButton", "transcriptDialog", "transcriptCloseButton", "latestTranscriptButton",
  "callActions", "startButton", "muteButton", "screenShareButton", "cameraButton", "cameraFlipButton", "screenshotButton", "screenshotInput",
  "cameraPreview", "cameraPermissionHelp", "endButton", "transcript", "transcriptEmpty",
  "toolFeed", "toolFeedState", "toolItems", "repeatFeed", "repeatFeedState", "repeatItems", "composer", "textInput", "sendButton", "toastRegion",
  "microphoneNotice", "microphonePermissionTitle", "microphonePermissionText",
  "settingsDialog", "panelSettingsForm", "settingsCloseButton", "settingsCancelButton",
  "settingsApiKey", "settingsToggleKeyButton", "settingsTavilyKey", "settingsToggleTavilyKeyButton",
  "settingsMapsKey", "settingsToggleMapsKeyButton", "settingsMapsUseLocation",
  "settingsApiKeyHint", "settingsVoiceName", "settingsAuxiliaryModel", "settingsShowCaption", "settingsProactiveVideo", "settingsTextOnly", "settingsKeepAwake", "settingsKeepAwakeHint",
  "settingsTestButton", "settingsTestStatus",
  "settingsCompanionPrompt", "settingsResetPromptButton", "settingsMemoryEnabled", "settingsMemoryBudget",
  "memoryUsage", "newMemoryButton", "newMemoryEditor", "newMemoryContent", "newMemoryLocked",
  "saveNewMemoryButton", "cancelNewMemoryButton", "memoryList",
  "historyDialog", "historyCloseButton", "historySearchInput", "exportAllHistoryButton", "deleteAllHistoryButton", "historyList",
].map((id) => [id, document.getElementById(id)]));

let microphonePermissionStatus = null;
let transcriptRenderPending = false;
let followTranscript = true;
let avatarController = null;
let lipSync = null;
let avatarFrameTime = performance.now();
let avatarPendingDelta = 0;
const AVATAR_IDLE_FRAME_SECONDS = 1 / 20;
const avatarStateMachine = new AvatarStateMachine();

let sourceBusyLabel = "";

const state = {
  settings: await loadAppSettings(storageBackend),
  source: await loadSource(),
  sessionSources: [],
  memories: await loadMemories(),
  history: await loadHistory(),
  session: null,
  audio: null,
  videoSource: null,
  videoKind: null,
  started: false,
  ending: false,
  muted: false,
  microphoneActive: false,
  activeMode: null,
  activeProactiveVideo: false,
  activeMemoryEnabled: false,
  activeMemoryConfig: null,
  memoryProcessing: false,
  status: "ready",
  transcript: new TranscriptCollector(),
  tools: new Map(),
  repeatedReplies: [],
  historyQuery: "",
  sessionStartedAt: null,
  cameraFacing: "user",
  screenshotBusy: false,
  needsResume: false,
  hiddenReconnect: false,
  updateReady: false,
  recoveryDraft: null,
};

const lifecycle = createLifecycle({
  getWakeLockWanted: () => state.settings.ipad.keepAwake,
  onDraftTick: () => void saveTranscriptDraft(),
  onHidden: () => void saveTranscriptDraft(),
  onVisible: ({ hiddenMs }) => void handleForeground(hiddenMs),
});

renderAll();
renderPlatform();
void initializeAvatar();
void checkRecoveryDraft();
registerServiceWorker();
watchKeyboard();

function populateVoiceOptions(select) {
  for (const voice of VOICES) {
    const option = document.createElement("option");
    option.value = voice;
    option.textContent = voice;
    select.appendChild(option);
  }
}

populateVoiceOptions(elements.settingsVoiceName);

const mindmapPanel = createMindmapPanel({
  getText: mindmapText,
  getSettings: () => ({ apiKey: state.settings.apiKey, model: state.settings.auxiliaryModel }),
  onNeedKey: openSettings,
  enlarge: (button, dialog) => {
    button.textContent = dialog.classList.toggle("is-fullscreen") ? "縮小檢視" : "放大檢視";
  },
  share: true,
});
elements.mindmapButton.addEventListener("click", () => void mindmapPanel.showLast());
elements.sourceMindmapButton.addEventListener("click", () => void mindmapPanel.start("source"));
elements.transcriptMindmapButton.addEventListener("click", () => void mindmapPanel.start("conversation"));
elements.settingsButton.addEventListener("click", openSettings);
elements.voiceStage.addEventListener("pointermove", followAvatarPointer);
elements.trueManAvatarCanvas.addEventListener("pointerdown", (event) => { followAvatarPointer(event); avatarController?.tap?.(); });
elements.historyButton.addEventListener("click", openHistory);
elements.historyCloseButton.addEventListener("click", closeHistory);
elements.historyDialog.addEventListener("click", (event) => {
  if (event.target === elements.historyDialog) closeHistory();
});
elements.historySearchInput.addEventListener("input", () => {
  state.historyQuery = elements.historySearchInput.value;
  renderHistoryList();
});
elements.exportAllHistoryButton.addEventListener("click", exportAllHistory);
elements.deleteAllHistoryButton.addEventListener("click", deleteAllHistory);
elements.historyList.addEventListener("click", handleHistoryListClick);
elements.historyList.addEventListener("change", handleHistoryListChange);
elements.settingsCloseButton.addEventListener("click", closeSettings);
elements.settingsCancelButton.addEventListener("click", closeSettings);
elements.settingsToggleKeyButton.addEventListener("click", () => toggleSecretField(elements.settingsApiKey, elements.settingsToggleKeyButton));
elements.settingsToggleTavilyKeyButton.addEventListener("click", () => toggleSecretField(elements.settingsTavilyKey, elements.settingsToggleTavilyKeyButton));
elements.settingsToggleMapsKeyButton.addEventListener("click", () => toggleSecretField(elements.settingsMapsKey, elements.settingsToggleMapsKeyButton));
elements.settingsTestButton.addEventListener("click", testAndSaveSettings);
elements.settingsResetPromptButton.addEventListener("click", () => {
  elements.settingsCompanionPrompt.value = DEFAULT_COMPANION_SYSTEM_PROMPT;
});
elements.settingsMemoryBudget.addEventListener("input", renderMemoryList);
elements.settingsMemoryEnabled.addEventListener("change", renderMemoryList);
elements.newMemoryButton.addEventListener("click", openNewMemoryEditor);
elements.cancelNewMemoryButton.addEventListener("click", closeNewMemoryEditor);
elements.saveNewMemoryButton.addEventListener("click", saveNewMemory);
elements.memoryList.addEventListener("click", handleMemoryListClick);
elements.panelSettingsForm.addEventListener("submit", submitSettings);
elements.settingsDialog.addEventListener("click", (event) => {
  if (event.target === elements.settingsDialog) closeSettings();
});
elements.readingModeButton.addEventListener("click", () => setConversationMode("reading"));
elements.companionModeButton.addEventListener("click", () => setConversationMode("companion"));
setupSourceMenu({ toggle: elements.sourceMenuButton, list: elements.sourceMenuList });
elements.pasteSourceButton.addEventListener("click", pasteReadingSource);
elements.urlSourceButton.addEventListener("click", openUrlSourceDialog);
elements.pasteForm.addEventListener("submit", submitPasteDialog);
elements.urlForm.addEventListener("submit", submitUrlDialog);
for (const [button, dialog] of [
  [elements.pasteCloseButton, elements.pasteDialog], [elements.pasteCancelButton, elements.pasteDialog],
  [elements.urlCloseButton, elements.urlDialog], [elements.urlCancelButton, elements.urlDialog],
]) button.addEventListener("click", () => dialog.close());
elements.urlDialog.addEventListener("close", () => urlAbort?.abort());
elements.previewCloseButton.addEventListener("click", () => elements.previewDialog.close());
elements.previewCancelButton.addEventListener("click", () => elements.previewDialog.close());
elements.previewApplyButton.addEventListener("click", () => {
  previewDecision = true;
  elements.previewDialog.close();
});
elements.exportBackupButton.addEventListener("click", () => exportBackup(false));
elements.exportBackupKeysButton.addEventListener("click", () => exportBackup(true));
elements.importBackupButton.addEventListener("click", startBackupImport);
elements.backupFileInput.addEventListener("change", handleBackupFile);
elements.clearSourceButton.addEventListener("click", clearCurrentSource);
elements.uploadButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", handleFileUpload);
elements.startButton.addEventListener("click", startSession);
elements.muteButton.addEventListener("click", toggleMute);
elements.screenShareButton.addEventListener("click", () => toggleVideoSource("screen"));
elements.cameraButton.addEventListener("click", () => toggleVideoSource("camera"));
elements.cameraFlipButton.addEventListener("click", flipCamera);
elements.screenshotButton.addEventListener("click", () => elements.screenshotInput.click());
elements.screenshotInput.addEventListener("change", handleScreenshotUpload);
elements.recoverSaveButton.addEventListener("click", saveRecoveredDraft);
elements.recoverDiscardButton.addEventListener("click", discardRecoveredDraft);
elements.reloadButton.addEventListener("click", () => location.reload());
elements.endButton.addEventListener("click", () => endSession());
elements.composer.addEventListener("submit", sendText);
elements.textInput.addEventListener("keydown", handleTextInputKeydown);
elements.textInput.addEventListener("input", renderControls);
elements.sourceDetailsButton.addEventListener("click", () => elements.sourceDialog.showModal());
elements.sourceCloseButton.addEventListener("click", () => elements.sourceDialog.close());
elements.transcriptButton.addEventListener("click", () => {
  elements.transcriptDialog.showModal();
  renderTranscript();
});
elements.transcriptCloseButton.addEventListener("click", () => elements.transcriptDialog.close());
elements.latestTranscriptButton.addEventListener("click", () => {
  followTranscript = true;
  elements.transcript.scrollTop = elements.transcript.scrollHeight;
  elements.latestTranscriptButton.classList.add("is-hidden");
});
elements.transcript.addEventListener("scroll", () => {
  if (!elements.transcriptDialog.open) return;
  followTranscript = elements.transcript.scrollHeight - elements.transcript.clientHeight - elements.transcript.scrollTop < 32;
  elements.latestTranscriptButton.classList.toggle("is-hidden", followTranscript);
});
for (const dialog of [elements.sourceDialog, elements.transcriptDialog, elements.pasteDialog, elements.urlDialog, elements.previewDialog]) {
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
}

void monitorMicrophonePermission();

async function clearTemporaryContent() {
  state.transcript = new TranscriptCollector();
  followTranscript = true;
  state.source = null;
  await clearSource();
}

function applySource(source) {
  if (JSON.stringify(state.source) === JSON.stringify(source)) return;
  state.source = source;
  if (state.started && !state.ending && state.activeMode === "reading") {
    state.session?.updateSource(source);
    if (source && !state.sessionSources.some((item) => item.title === source.title)) {
      state.sessionSources.push({ title: source.title });
    }
  }
  renderSource();
  renderControls();
}

async function clearCurrentSource() {
  try {
    await clearSource();
    applySource(null);
    toast("已清除目前來源，可以重新貼上、輸入網址或選擇檔案。");
  } catch (error) {
    toast(`移除來源失敗：${error.message}`, true);
  }
}

async function initializeAvatar() {
  try {
    const controller = await prepareAvatarController();
    commitAvatarController(controller);
  } catch (error) {
    console.warn("PageAsk Avatar 初始化失敗：", error.message);
    elements.avatarFallback.classList.remove("is-hidden");
    elements.avatarFallback.querySelector("span:last-child").textContent = "語音模式";
  }
  requestAnimationFrame(updateAvatarFrame);
}

async function prepareAvatarController() {
  let loadError = null;
  const controller = new TrueManAvatarController(elements.trueManAvatarCanvas, {
    onLoading: (progress) => showAvatarLoading(progress),
    onError: (error) => { loadError = error; showAvatarError(error); },
  });
  const loaded = await controller.load(new URL("./avatars/luna/", document.baseURI).href);
  if (!loaded) {
    controller.dispose();
    throw loadError || new Error("Luna Avatar 載入失敗。");
  }
  return controller;
}

function commitAvatarController(controller) {
  avatarController = controller;
  avatarController.setState(avatarStateMachine.state);
  avatarController.resetAnimation?.();
  avatarPendingDelta = 0;
  avatarController.resize?.();
  elements.avatarFallback.classList.add("is-hidden");
}

function showAvatarLoading(progress) {
  if (avatarController) return;
  elements.avatarFallback.classList.remove("is-hidden");
  elements.avatarFallback.querySelector("span:last-child").textContent = `Luna ${Math.round(progress * 100)}%`;
}

function showAvatarError(error) {
  if (avatarController) return;
  elements.avatarFallback.classList.remove("is-hidden");
  elements.avatarFallback.querySelector("span:last-child").textContent = "Avatar 無法載入";
  console.warn("PageAsk Luna Avatar:", error.message);
}

// Luna turns toward the pointer and shrinks back when touched.
function followAvatarPointer(event) {
  if (!avatarController?.setAim) return;
  const rect = elements.trueManAvatarCanvas.getBoundingClientRect();
  const unit = rect.width * 0.6;
  if (!unit) return;
  avatarController.setAim(
    (event.clientX - rect.left - rect.width / 2) / unit,
    (event.clientY - rect.top - rect.height * 0.3) / unit,
  );
}

function updateAvatarFrame(now) {
  const delta = Math.min(0.1, Math.max(0, (now - avatarFrameTime) / 1000));
  avatarFrameTime = now;
  if (document.visibilityState === "visible" && avatarController) {
    const playing = Boolean(state.audio?.isPlaying());
    avatarPendingDelta += delta;
    // Idle panels only need a gentle breathing loop, so render at a lower rate.
    if (state.started || playing || avatarController.needsFrame?.() || avatarPendingDelta >= AVATAR_IDLE_FRAME_SECONDS) {
      const mouth = lipSync?.update(playing);
      if (mouth) avatarController.setViseme(mouth.viseme, mouth.weight, mouth.rms);
      avatarController.setState(avatarStateMachine.state);
      avatarController.setSearching?.(Boolean(state.session?.toolJobs.size));
      avatarController.update(avatarPendingDelta, playing);
      avatarPendingDelta = 0;
    }
  }
  requestAnimationFrame(updateAvatarFrame);
}

async function handleFileUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || state.ending || state.memoryProcessing) return;
  setBusy(elements.uploadButton, true, "解析中…");
  try {
    const text = await parseSourceFile(file);
    await applyNewSource({ kind: "file", title: file.name, mimeType: file.type, text }, "檔案");
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(elements.uploadButton, false);
  }
}

// 建立、保存並套用新的閱讀來源；貼上、網址與檔案三種入口共用。
// input 為 createActiveSource 的輸入（{ kind, title, url?, text }），label 只用於提示文字。
async function applyNewSource(input, label = "來源") {
  const source = createActiveSource(input);
  await saveSource(source);
  applySource(source);
  toast(source.truncated
    ? `${label}已載入，超出 Live 來源上限的部分已截斷。`
    : source.tokenWarning
      ? `${label}已載入，來源較長，可能增加 Live 對談延遲。`
      : `${label}已載入。`);
  return source;
}

// ---- 來源：貼上、網址、備份 -----------------------------------------------------------------
let urlAbort = null;
let previewDecision = false;

function openPasteDialog() {
  elements.pasteTextarea.value = "";
  if (!elements.pasteDialog.open) elements.pasteDialog.showModal();
}

// iPadOS 要求 readText() 在點擊事件的同步段落中呼叫（並會跳出「貼上」確認），所以這裡不能有任何 await。
function pasteReadingSource() {
  if (state.ending || state.memoryProcessing) return;
  if (!capabilities.clipboardRead) return openPasteDialog();
  let pending;
  try {
    pending = navigator.clipboard.readText();
  } catch {
    return openPasteDialog();
  }
  pending.then(
    (text) => {
      if (text.trim()) return handlePastedText(text);
      toast("剪貼簿是空的，請先用捷徑或 Userscript 複製網頁內容，或在這裡手動貼上。", true);
      openPasteDialog();
    },
    () => openPasteDialog(),
  ).catch((error) => toast(error.message, true));
}

async function submitPasteDialog(event) {
  event.preventDefault();
  const text = elements.pasteTextarea.value;
  if (!text.trim()) return toast("請先貼上內容。", true);
  elements.pasteDialog.close();
  await handlePastedText(text);
}

async function handlePastedText(text) {
  const parsed = parseClipboardSource(text);
  try {
    if (parsed.type === "empty") return toast("沒有可用的內容。", true);
    if (parsed.type === "url") return await handleSourceUrl(parsed.url);
    await previewAndApplySource(parsed.input, parsed.type === "source" ? "網頁" : "貼上的文字");
  } catch (error) {
    toast(error.message, true);
  }
}

// 先顯示標題、網址、字數與 token 估計，使用者按「使用這份來源」才套用。
async function previewAndApplySource(input, label) {
  const source = createActiveSource(input); // 沒有文字或類型不支援時在這裡丟出錯誤
  renderSourcePreview(source);
  previewDecision = false;
  elements.previewDialog.showModal();
  await new Promise((resolve) => elements.previewDialog.addEventListener("close", resolve, { once: true }));
  if (!previewDecision) return null;
  return applyNewSource(input, label);
}

function renderSourcePreview(source) {
  const kindLabels = { "web-selection": "網頁反白", "web-block": "網頁區塊", "web-page": "網頁全文" };
  elements.previewKind.textContent = kindLabels[source.kind] || "參考來源";
  elements.previewTitle.textContent = source.title;
  elements.previewStats.textContent = `${source.retainedChars.toLocaleString()} 字 · 約 ${source.retainedTokens.toLocaleString()} tokens${source.truncated ? " · 已截斷" : ""}`;
  elements.previewText.textContent = excerpt(source.text, 220);
  if (source.url) {
    elements.previewLink.href = source.url;
    elements.previewLink.classList.remove("is-hidden");
  } else {
    elements.previewLink.removeAttribute("href");
    elements.previewLink.classList.add("is-hidden");
  }
  if (source.truncated) {
    elements.previewWarning.textContent = `原始內容約 ${source.originalTokens.toLocaleString()} tokens，超出 Live 來源上限，只會保留前 ${source.retainedTokens.toLocaleString()} tokens。`;
  } else if (source.tokenWarning) {
    elements.previewWarning.textContent = `來源約 ${source.retainedTokens.toLocaleString()} tokens，已接近 Live 對談建議上限。`;
  }
  elements.previewWarning.classList.toggle("is-hidden", !(source.truncated || source.tokenWarning));
}

function openUrlSourceDialog() {
  if (state.ending || state.memoryProcessing) return;
  elements.urlInput.value = "";
  showUrlStatus("");
  setUrlBusy(false);
  elements.urlDialog.showModal();
}

function showUrlStatus(message, isError = false) {
  elements.urlStatus.textContent = message;
  elements.urlStatus.className = `test-status${isError ? " is-error" : ""}`;
}

function setUrlBusy(busy) {
  elements.urlApplyButton.disabled = busy;
  elements.urlInput.disabled = busy;
  elements.urlApplyButton.textContent = busy ? "讀取中…" : "讀取";
}

async function submitUrlDialog(event) {
  event.preventDefault();
  const url = elements.urlInput.value.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) {
    return showUrlStatus("請輸入以 http:// 或 https:// 開頭的網址。", true);
  }
  await handleSourceUrl(url);
}

// 由輔助模型用 url_context 讀取；對話框維持開啟以顯示進度，「取消」或關閉對話框會中止請求。
async function handleSourceUrl(url) {
  if (urlAbort) return;
  if (!state.settings.apiKey) {
    toast("請先輸入 Gemini API key。", true);
    if (elements.urlDialog.open) elements.urlDialog.close();
    return openSettings();
  }
  elements.urlInput.value = url;
  if (!elements.urlDialog.open) elements.urlDialog.showModal();
  const controller = new AbortController();
  urlAbort = controller;
  setUrlBusy(true);
  showUrlStatus("正在請輔助模型讀取網頁，可能需要 10–30 秒…");
  try {
    const page = await fetchUrlSource(url, {
      apiKey: state.settings.apiKey,
      model: state.settings.auxiliaryModel,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    elements.urlDialog.close();
    await applyNewSource({ kind: "web-page", title: page.title || new URL(url).hostname, url: page.url, text: page.text }, "網頁");
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    showUrlStatus(ipadErrorMessage(error), true);
  } finally {
    if (urlAbort === controller) urlAbort = null;
    setUrlBusy(false);
  }
}

// ---- 備份 -----------------------------------------------------------------------------------
function backupBlocked() {
  if (state.started || state.ending || state.memoryProcessing) {
    toast("對談或記憶整理進行中，請先結束後再匯入。", true);
    return true;
  }
  return false;
}

async function exportBackup(includeKeys) {
  if (includeKeys && !confirm("備份檔會以明文包含 API key，請妥善保管，不要分享給他人。確定要匯出嗎？")) return;
  try {
    const backup = createBackup({ settings: state.settings, memories: state.memories, history: state.history }, { includeKeys });
    const result = await downloadBackup(backup, backupFilename(new Date(), { includeKeys }));
    if (result !== "cancelled") toast(result === "shared" ? "已開啟分享表單，可選「儲存到檔案」。" : "備份檔已下載。");
  } catch (error) {
    toast(`匯出失敗：${error.message}`, true);
  }
}

function startBackupImport() {
  if (backupBlocked()) return;
  elements.backupFileInput.click();
}

async function handleBackupFile(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || backupBlocked()) return;
  try {
    const parsed = parseBackup(await file.text());
    const summary = `${parsed.memories.length} 條記憶、${parsed.history.length} 筆歷史紀錄`;
    if (!confirm(`即將匯入備份（${summary}），並取代目前的設定、記憶與歷史紀錄。備份中沒有 API key 時會保留目前的 key。確定要匯入嗎？`)) return;
    state.settings = await saveAppSettings(mergeImportedSettings(state.settings, parsed.settings), storageBackend);
    state.memories = await saveMemories(parsed.memories);
    state.history = await saveHistory(parsed.history);
    void lifecycle.refresh();
    renderAll();
    renderHistoryList();
    await openSettings(); // 以匯入後的值重新填入設定表單與記憶清單
    toast(`已匯入備份（${summary}）。`);
  } catch (error) {
    toast(`匯入失敗：${error.message}`, true);
  }
}

// 對話只能用 preview()；snapshot() 會清空緩衝，讓歷史紀錄出現重複句子。
function mindmapText(scope) {
  if (scope === "source") return state.source ? `${state.source.title}\n${state.source.text}` : "";
  return state.transcript.preview()
    .map((line) => `${line.role === "user" ? "使用者" : "小書僮"}：${line.text}`)
    .join("\n");
}

// 注意：Safari 要求 AudioContext 在點擊的同步呼叫鏈中建立並 resume，
// 所以在 audio.prepare() 之前不能有任何 await（設定與記憶都用記憶體中的最新狀態）。
async function startSession() {
  if (state.started || state.ending || state.memoryProcessing) return;
  if (!state.settings.apiKey) {
    toast("請先輸入 Gemini API key。", true);
    await openSettings();
    return;
  }

  const mode = state.settings.conversationMode;
  if (mode === "reading" && !state.source) {
    return toast("請先貼上閱讀來源、輸入網址或選擇檔案。", true);
  }
  const useMicrophone = !state.settings.textOnly;
  const audio = new BrowserAudioEngine({
    onAudioChunk: (bytes) => state.session?.sendAudio(bytes),
    onLevel: (level) => { elements.levelBar.style.width = `${Math.round(level * 100)}%`; },
    onOutputStarted: () => { avatarStateMachine.toSpeaking(); avatarController?.finishTurn(); },
    onOutputDrained: () => { lipSync?.reset(); avatarController?.finishSpeech(); if (state.started) avatarStateMachine.toListening(); },
    onStateChange: handleAudioStateChange,
  });
  try {
    audio.prepare();
  } catch (error) {
    return toast(`無法開始對談：${friendlyApiError(error)}`, true);
  }

  state.audio = audio;
  state.started = true;
  state.sessionStartedAt = Date.now();
  state.activeMode = mode;
  state.sessionSources = mode === "reading" && state.source ? [{ title: state.source.title }] : [];
  state.activeMemoryEnabled = mode === "companion" && state.settings.companionMemoryEnabled;
  state.activeMemoryConfig = state.activeMemoryEnabled ? {
    apiKey: state.settings.apiKey,
    budgetTokens: state.settings.companionMemoryBudgetTokens,
    model: state.settings.auxiliaryModel,
  } : null;
  const promptMemories = state.activeMemoryEnabled
    ? fitMemoriesToBudget(state.memories, state.activeMemoryConfig.budgetTokens)
    : { memories: [], omittedCount: 0 };
  if (promptMemories.omittedCount) {
    toast(`記憶超過本次預算，已省略 ${promptMemories.omittedCount} 條。`);
  }
  state.microphoneActive = useMicrophone;
  // 本次連線實際採用的值；對談中改設定要到下次才生效。
  state.activeProactiveVideo = state.settings.proactiveVideo;
  state.muted = !useMicrophone;
  state.transcript = new TranscriptCollector();
  state.tools.clear();
  state.repeatedReplies = [];
  state.needsResume = false;
  elements.toolFeed.open = false;
  renderRepeatedReplies();
  setStatus(useMicrophone ? "permission" : "connecting");
  renderAll();
  void lifecycle.setConversationActive(true);

  const initialSource = state.source;
  const { tavilyApiKey, mapsApiKey } = state.settings;
  const webSearch = Boolean(tavilyApiKey);
  const systemInstruction = mode === "companion"
    ? buildCompanionSystemInstruction(
      state.settings.companionSystemPrompt,
      promptMemories.memories.map((memory) => memory.content),
      new Date(),
      { webSearch },
    )
    : buildSystemInstruction(state.source, { webSearch });
  const mapsEnabled = Boolean(mapsApiKey);
  const companion = mode === "companion";
  const workspaceInstruction = `${buildMindmapRules({ companion })}${mapsEnabled ? buildFindPlaceRules({ webSearch }) : ""}`;
  // 網路搜尋改由 iPad 版自己的 handler 執行，才能把 CORS 失敗轉成清楚的說明。
  const additionalToolDeclarations = [
    buildMindmapDeclaration({ companion }),
    ...(webSearch ? [{ ...WEB_SEARCH_FUNCTION_DECLARATION, behavior: "NON_BLOCKING" }] : []),
    ...(mapsEnabled ? [buildFindPlaceDeclaration({ webSearch })] : []),
  ];
  const toolHandlers = {
    ...createMindmapToolHandlers(mindmapPanel, { companion }),
    ...(webSearch ? createSearchToolHandlers(tavilyApiKey) : {}),
    ...(mapsEnabled ? createPlaceToolHandlers() : {}),
  };

  try {
    if (useMicrophone && await monitorMicrophonePermission() === "denied") {
      throw Object.assign(new Error("麥克風權限目前已封鎖。"), { name: "NotAllowedError" });
    }
    await audio.start({ captureMicrophone: useMicrophone });
    if (state.audio !== audio) return;
    lipSync = new LipSyncAnalyzer(audio.getAnalyser());
    if (useMicrophone) renderMicrophonePermission("granted");
    state.session = new GuardedLiveSession({
      apiKey: state.settings.apiKey,
      tavilyApiKey: "",
      liveModel: DEFAULT_LIVE_MODEL,
      voiceName: state.settings.voiceName,
      auxiliaryModel: state.settings.auxiliaryModel,
      systemInstruction: `${systemInstruction}${workspaceInstruction}`,
      additionalToolDeclarations,
      toolHandlers,
      autoContinueIncompleteText: !useMicrophone,
      proactiveVideo: state.activeProactiveVideo,
    }, {
      onStatus: setStatus,
      onAudio: (bytes) => state.audio?.playPcm24k(bytes),
      onUserTranscript: (text) => { state.transcript.onUser(text); avatarController?.noteUserSpeech?.(); scheduleTranscriptRender(); },
      onModelTranscript: (text) => { state.transcript.onModel(text); scheduleTranscriptRender(); },
      onInterrupted: () => { state.audio?.flushPlayback(); state.transcript.onInterrupted(); scheduleTranscriptRender(); },
      onTurnComplete: () => { state.transcript.onTurnComplete(); scheduleTranscriptRender(); },
      onYoutubeAnalysis: handleYoutubeAnalysisEvent,
      onEmotion: (emotion) => {
        avatarController?.setEmotion(emotion);
      },
      onGesture: (gesture) => {
        avatarController?.playGesture(gesture);
      },
      onTool: handleToolEvent,
      onRepeatedReply: handleRepeatedReply,
      onLog: (event, detail) => console.info("[live]", new Date().toISOString().slice(11, 23), event, JSON.stringify(detail)),
      onError: (error) => {
        // 背景中斷線不結束對談：回到前景時 handleForeground 會用 resumption handle 重連。
        if (document.visibilityState === "hidden") {
          state.needsResume = true;
          setStatus("reconnecting");
          return;
        }
        toast(friendlyApiError(error), true);
        void endSession(false, false);
      },
    });
    state.session.start();
    if (mode === "reading" && state.source !== initialSource) state.session.updateSource(state.source);
  } catch (error) {
    if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
      renderMicrophonePermission("denied");
    }
    toast(`無法開始對談：${ipadErrorMessage(error)}`, true);
    await endSession(false, false);
  }
}

// 麥克風權限被拒的說明改成 iPad 的操作路徑。
function ipadErrorMessage(error) {
  if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
    return "麥克風權限被拒絕，請到 iPad「設定 → Safari → 麥克風」或網址列的「大小」選單允許 PageAsk。";
  }
  return describeCorsError(error) || friendlyApiError(error);
}

async function openSettings() {
  state.settings = await loadAppSettings(storageBackend);
  state.memories = await loadMemories();
  elements.settingsApiKey.value = state.settings.apiKey;
  elements.settingsTavilyKey.value = state.settings.tavilyApiKey;
  elements.settingsMapsKey.value = state.settings.mapsApiKey;
  elements.settingsMapsUseLocation.checked = state.settings.mapsUseLocation;
  elements.settingsVoiceName.value = state.settings.voiceName;
  elements.settingsAuxiliaryModel.value = state.settings.auxiliaryModel;
  elements.settingsKeepAwake.checked = state.settings.ipad.keepAwake;
  elements.settingsApiKeyHint.classList.toggle("is-hidden", Boolean(state.settings.apiKey));
  elements.settingsShowCaption.checked = state.settings.showCaption;
  elements.settingsProactiveVideo.checked = state.settings.proactiveVideo;
  elements.settingsTextOnly.checked = state.settings.textOnly;
  elements.settingsCompanionPrompt.value = state.settings.companionSystemPrompt;
  elements.settingsMemoryEnabled.checked = state.settings.companionMemoryEnabled;
  elements.settingsMemoryBudget.value = state.settings.companionMemoryBudgetTokens;
  resetSecretFields();
  closeNewMemoryEditor();
  renderMemoryList();
  showSettingsTestStatus("");
  if (!elements.settingsDialog.open) elements.settingsDialog.showModal();
  // 先別叫出螢幕鍵盤；只有還沒填 key 時才直接聚焦。
  if (!state.settings.apiKey) elements.settingsApiKey.focus();
}

function closeSettings() {
  elements.settingsDialog.close();
  resetSecretFields();
}

function resetSecretFields() {
  for (const [input, button] of [
    [elements.settingsApiKey, elements.settingsToggleKeyButton],
    [elements.settingsTavilyKey, elements.settingsToggleTavilyKeyButton],
    [elements.settingsMapsKey, elements.settingsToggleMapsKeyButton],
  ]) {
    input.type = "password";
    button.textContent = "顯示";
  }
}

async function setConversationMode(mode) {
  if (state.started || state.ending || state.memoryProcessing || state.settings.conversationMode === mode) return;
  state.settings = await saveAppSettings({ ...state.settings, conversationMode: mode }, storageBackend);
  await clearTemporaryContent();
  setStatus("ready");
  renderAll();
}

function memoryEditingBlocked() {
  if (!state.memoryProcessing) return false;
  toast("小書僮正在整理記憶，請稍候再編輯。", true);
  return true;
}

function openNewMemoryEditor() {
  if (memoryEditingBlocked()) return;
  elements.newMemoryContent.value = "";
  elements.newMemoryLocked.checked = true;
  elements.newMemoryEditor.classList.remove("is-hidden");
  elements.newMemoryContent.focus();
}

function closeNewMemoryEditor() {
  elements.newMemoryEditor.classList.add("is-hidden");
  elements.newMemoryContent.value = "";
  elements.newMemoryLocked.checked = true;
}

async function saveNewMemory() {
  if (memoryEditingBlocked()) return;
  const memory = createMemory(elements.newMemoryContent.value, elements.newMemoryLocked.checked);
  if (!memory) return toast("記憶內容不可空白。", true);
  const fitted = await saveMemoriesWithinBudget([...state.memories, memory], undefined, memory.id);
  if (!fitted.saved) return toast("這條記憶超過目前可用預算，請縮短內容或提高預算。", true);
  closeNewMemoryEditor();
  renderMemoryList();
  toast(memoryBudgetNotice(fitted, "已新增一條記憶。"), fitted.lockedOverBudget);
}

async function handleMemoryListClick(event) {
  const button = event.target.closest("button[data-memory-action]");
  if (!button || memoryEditingBlocked()) return;
  const item = button.closest("[data-memory-id]");
  const memory = state.memories.find((entry) => entry.id === item?.dataset.memoryId);
  if (!memory) return;

  if (button.dataset.memoryAction === "delete") {
    if (!confirm("確定要刪除這條長期記憶嗎？")) return;
    await saveMemoriesWithinBudget(state.memories.filter((entry) => entry.id !== memory.id));
    renderMemoryList();
    toast("記憶已刪除。 ");
    return;
  }

  const updated = updateMemory(
    memory,
    item.querySelector("textarea").value,
    item.querySelector('input[type="checkbox"]').checked,
  );
  if (!updated) return toast("記憶內容不可空白。", true);
  const fitted = await saveMemoriesWithinBudget(
    state.memories.map((entry) => entry.id === memory.id ? updated : entry),
    undefined,
    updated.id,
  );
  if (!fitted.saved) return toast("更新後的記憶超過目前可用預算，請縮短內容或提高預算。", true);
  renderMemoryList();
  toast(memoryBudgetNotice(fitted, "記憶已更新。"), fitted.lockedOverBudget);
}

async function saveMemoriesWithinBudget(
  memories,
  budgetTokens = Number(elements.settingsMemoryBudget.value),
  requiredMemoryId = null,
) {
  const fitted = fitMemoriesToBudget(
    memories,
    budgetTokens || state.settings.companionMemoryBudgetTokens,
    { preserveAllLocked: true },
  );
  if (requiredMemoryId && !fitted.memories.some((memory) => memory.id === requiredMemoryId)) {
    return { ...fitted, saved: false };
  }
  state.memories = await saveMemories(fitted.memories);
  return { ...fitted, saved: true };
}

function memoryBudgetNotice(fitted, successMessage) {
  if (fitted.lockedOverBudget) {
    const omittedNotice = fitted.omittedCount
      ? `另有 ${fitted.omittedCount} 條未鎖定記憶因超額而移除。`
      : "";
    return `${successMessage} 鎖定記憶已超過預算，仍保留在本機；對談時只會載入預算容許的部分。${omittedNotice}`;
  }
  if (fitted.omittedCount) {
    return `${successMessage} 另有 ${fitted.omittedCount} 條較舊的未鎖定記憶因超額而移除。`;
  }
  return successMessage;
}

function toggleSecretField(input, button) {
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  button.textContent = showing ? "顯示" : "隱藏";
}

async function testAndSaveSettings() {
  const next = readSettingsForm();
  if (!next) return;
  setBusy(elements.settingsTestButton, true, "測試中…");
  showSettingsTestStatus("正在建立實際 Live 工作階段…");
  try {
    await runSettingsCheck("Gemini", () => checkRequiredModels(next.apiKey, { auxiliaryModel: next.auxiliaryModel }));
    await runSettingsCheck("Gemini", () => probeLiveModel(next.apiKey, { voiceName: next.voiceName }));
    if (next.tavilyApiKey) await runSettingsCheck("Tavily", () => checkTavilyKey(next.tavilyApiKey));
    if (next.mapsApiKey) await runSettingsCheck("Google 地圖", () => checkMapsKey(next.mapsApiKey));
    state.settings = await persistSettings(next);
    showSettingsTestStatus("Live 連線成功，設定已儲存。", false, true);
    if (state.memoryProcessing) return;
    const fitted = await saveMemoriesWithinBudget(state.memories, state.settings.companionMemoryBudgetTokens);
    if (fitted.omittedCount || fitted.lockedOverBudget) {
      toast(memoryBudgetNotice(fitted, "記憶已依新預算整理。"), fitted.lockedOverBudget);
    }
  } catch (error) {
    showSettingsTestStatus(error?.name === "CorsError" ? error.message : friendlyApiError(error), true);
  } finally {
    setBusy(elements.settingsTestButton, false);
  }
}

// 第三方服務的 fetch 失敗（沒有 HTTP 回應）在瀏覽器裡多半是 CORS，改顯示明確說明而不是一般的 key 錯誤。
// Gemini 本身有開放 CORS，所以它的 TypeError 代表網路問題。
function runSettingsCheck(service, check) {
  if (service === "Gemini") {
    return Promise.resolve().then(check).catch((error) => {
      if (isLikelyCorsError(error)) throw new Error("無法連線到 Google，請檢查網路連線。");
      throw error;
    });
  }
  return withCorsMessage(check, service);
}

async function persistSettings(next) {
  const saved = await saveAppSettings(next, storageBackend);
  state.settings = saved;
  renderMicrophonePermission(microphonePermissionStatus?.state || "unknown");
  void lifecycle.refresh();
  renderAll();
  return saved;
}

async function submitSettings(event) {
  event.preventDefault();
  const next = readSettingsForm();
  if (!next) return;
  try {
    state.settings = await persistSettings(next);
  } catch (error) {
    showSettingsTestStatus(error.message || "設定儲存失敗。", true);
    toast(error.message || "設定儲存失敗。", true);
    return;
  }
  closeSettings();
  if (state.memoryProcessing) {
    renderAll();
    return toast("設定已儲存；記憶預算會在本次整理完成後的下次儲存套用。");
  }
  const fitted = await saveMemoriesWithinBudget(state.memories, state.settings.companionMemoryBudgetTokens);
  renderAll();
  toast(memoryBudgetNotice(fitted, "設定已儲存。"), fitted.lockedOverBudget);
}

function readSettingsForm() {
  const apiKey = elements.settingsApiKey.value.trim();
  if (!apiKey) {
    showSettingsTestStatus("請先輸入 API key。", true);
    elements.settingsApiKey.focus();
    return null;
  }
  const auxiliaryRaw = elements.settingsAuxiliaryModel.value.trim();
  const auxiliaryModel = auxiliaryRaw ? cleanModelId(auxiliaryRaw) : AUXILIARY_MODEL;
  if (!auxiliaryModel) {
    showSettingsTestStatus("輔助模型名稱格式不正確，只能包含英數字、點、底線與連字號。", true);
    elements.settingsAuxiliaryModel.focus();
    return null;
  }
  return {
    ...state.settings,
    apiKey,
    tavilyApiKey: elements.settingsTavilyKey.value.trim(),
    mapsApiKey: elements.settingsMapsKey.value.trim(),
    mapsUseLocation: elements.settingsMapsUseLocation.checked,
    voiceName: elements.settingsVoiceName.value,
    auxiliaryModel,
    ipad: cleanIpadSettings({ keepAwake: elements.settingsKeepAwake.checked }),
    showCaption: elements.settingsShowCaption.checked,
    proactiveVideo: elements.settingsProactiveVideo.checked,
    textOnly: elements.settingsTextOnly.checked,
    companionSystemPrompt: elements.settingsCompanionPrompt.value,
    companionMemoryEnabled: elements.settingsMemoryEnabled.checked,
    companionMemoryBudgetTokens: Number(elements.settingsMemoryBudget.value),
  };
}

function showSettingsTestStatus(message, isError = false, isSuccess = false) {
  elements.settingsTestStatus.textContent = message;
  elements.settingsTestStatus.className = `test-status ${isError ? "is-error" : isSuccess ? "is-success" : ""}`;
}

async function endSession(showNotice = true, processMemory = true) {
  if ((!state.started && !state.audio) || state.ending) return;
  state.ending = true;
  const completedMode = state.activeMode;
  const shouldProcessMemory = processMemory && completedMode === "companion" && state.activeMemoryEnabled;
  const transcript = state.transcript.snapshot();

  void lifecycle.setConversationActive(false);
  stopVideoSource();
  state.session?.stop();
  state.session = null;
  await state.audio?.stop();
  state.audio = null;
  lipSync?.reset();
  lipSync = null;
  state.started = false;
  state.muted = false;
  state.microphoneActive = false;

  let historySaved = !transcript.length;
  if (transcript.length) {
    const entry = createHistoryEntry({
      mode: completedMode,
      sources: completedMode === "reading" ? state.sessionSources : [],
      transcript,
      startedAt: state.sessionStartedAt,
      endedAt: Date.now(),
    });
    const { history, evictedCount, warning } = addHistoryEntry(state.history, entry);
    try {
      state.history = await saveHistory(history);
      historySaved = true;
      if (evictedCount) toast(`已清除 ${evictedCount} 筆最舊且未釘選的歷史紀錄。`);
      if (warning) toast(warning, true);
    } catch (error) {
      toast(`歷史紀錄儲存失敗：${error.message}`, true);
    }
  }

  // 正常結束才刪草稿；歷史紀錄存檔失敗時保留，下次啟動還能救回。
  if (historySaved) await draftStore.clear().catch(() => {});

  let notice = transcript.length ? "對談已結束，逐字稿已保存至歷史紀錄。" : "對談已結束。";
  let noticeIsError = false;
  if (shouldProcessMemory && transcript.length) {
    state.memoryProcessing = true;
    setStatus("processing-memory");
    renderAll();
    try {
      const result = await processCompanionMemory({
        apiKey: state.activeMemoryConfig.apiKey,
        transcript,
        memories: state.memories,
        budgetTokens: state.activeMemoryConfig.budgetTokens,
        model: state.activeMemoryConfig.model,
      });
      state.memories = await saveMemories(result.memories);
      const changes = [];
      if (result.additions) changes.push(`新增 ${result.additions} 條`);
      if (result.updates) changes.push(`更新 ${result.updates} 條`);
      if (result.consolidated) changes.push("完成超額整併");
      notice = changes.length
        ? `已整理完成，長期記憶${changes.join("、")}。`
        : "這次對話沒有需要更新的長期記憶。";
      if (result.warning) {
        notice = `${notice} ${result.warning}`;
        noticeIsError = true;
      }
    } catch (error) {
      notice = `記憶更新失敗：${friendlyApiError(error)}`;
      noticeIsError = true;
    } finally {
      state.transcript = new TranscriptCollector();
      state.memoryProcessing = false;
      if (elements.settingsDialog.open) renderMemoryList();
    }
  }

  state.ending = false;
  state.activeMode = null;
  state.activeMemoryEnabled = false;
  state.activeMemoryConfig = null;
  setStatus("stopped");
  renderAll();
  if (showNotice) toast(notice, noticeIsError);
  if (state.updateReady) showUpdateBar();
}

function toggleMute() {
  if (!state.started || !state.audio || !state.microphoneActive) return;
  state.muted = !state.muted;
  state.audio.setMuted(state.muted);
  if (state.muted) state.session?.endAudioStream();
  renderControls();
  renderStatus();
  toast(state.muted ? "麥克風已靜音。" : "麥克風已開啟。 ");
}

const VIDEO_SOURCES = {
  screen: { create: createScreenSource, label: "分享畫面", note: "使用者現在分享的是螢幕畫面。" },
  camera: { create: (callbacks) => createCameraSource(callbacks, { facingMode: state.cameraFacing }), label: "開鏡頭", note: "使用者現在改用鏡頭，之後的影格是鏡頭拍到的實景。" },
};

function stopVideoSource() {
  state.videoSource?.stop();
  state.videoSource = null;
  state.videoKind = null;
  elements.cameraPreview.srcObject = null;
  elements.cameraPreview.classList.add("is-hidden");
  elements.cameraFlipButton.classList.add("is-hidden");
}

// 一次只送一路影像：換來源時先停掉原本的，避免模型分不清畫面出處。
async function toggleVideoSource(kind) {
  const { create, label, note } = VIDEO_SOURCES[kind];
  const wasActive = state.videoKind === kind;
  stopVideoSource();
  if (wasActive) {
    renderControls();
    return toast(kind === "camera" ? "已關閉鏡頭。" : "已停止分享畫面。 ");
  }
  if (!state.started || state.ending || !state.session) return renderControls();
  const source = create({
    onFrame: (bytes) => state.session?.sendVideoFrame(bytes),
    onEnded: () => {
      if (state.videoSource !== source) return;
      stopVideoSource();
      renderControls();
      toast(kind === "camera" ? "鏡頭已中斷。" : "已停止分享畫面。 ");
    },
  });
  state.videoSource = source;
  state.videoKind = kind;
  elements.cameraPermissionHelp.classList.add("is-hidden");
  renderControls();
  try {
    await source.start();
    if (state.videoSource !== source) return source.stop();
    if (kind === "camera") {
      elements.cameraPreview.srcObject = source.stream;
      // 前鏡頭預覽鏡像，後鏡頭不鏡像。
      elements.cameraPreview.classList.toggle("is-rear", state.cameraFacing === "environment");
      elements.cameraPreview.classList.remove("is-hidden");
      elements.cameraFlipButton.classList.remove("is-hidden");
      void elements.cameraPreview.play().catch(() => {});
    }
    if (state.status === "listening") state.session?.sendContextNote(note);
    const seeing = kind === "camera" ? "鏡頭已開啟" : "正在分享畫面";
    toast(state.activeProactiveVideo
      ? `${seeing}，畫面有明顯變化時小書僮可能主動回應。`
      : `${seeing}，小書僮看得到畫面，開口問就好。`);
  } catch (error) {
    // 已經換成別的來源時，舊來源的失敗不需要再提示。
    if (state.videoSource !== source) return;
    stopVideoSource();
    const denied = error?.name === "NotAllowedError";
    if (denied && kind === "camera") {
      elements.cameraPermissionHelp.classList.remove("is-hidden");
      toast("鏡頭權限未允許。", true);
    } else {
      toast(denied ? "已取消分享畫面。" : `無法${label}：${error.message}`, !denied);
    }
  } finally {
    renderControls();
  }
}

// 切換前後鏡頭：停止目前串流後，用另一個 facingMode 重新取得。
async function flipCamera() {
  if (state.videoKind !== "camera") return;
  state.cameraFacing = state.cameraFacing === "user" ? "environment" : "user";
  stopVideoSource();
  elements.cameraFlipButton.classList.add("is-hidden");
  await toggleVideoSource("camera");
  if (state.videoKind !== "camera") {
    // 新鏡頭開不起來（例如沒有後鏡頭）：退回原本的鏡頭。
    state.cameraFacing = state.cameraFacing === "user" ? "environment" : "user";
  }
}

// 上傳截圖：縮圖成 JPEG 後當作一張影格送出，再補一句文字讓模型回應；一次只用一種視覺輸入。
async function handleScreenshotUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || !state.started || state.ending || !state.session) return;
  state.screenshotBusy = true;
  renderControls();
  try {
    const bytes = await imageFileToJpegBytes(file);
    if (!state.session || state.ending) return;
    if (state.videoKind) {
      stopVideoSource();
      renderControls();
    }
    if (!state.session.sendVideoFrame(bytes)) throw new Error("Live 尚未連線完成，請稍候再試。");
    if (!state.session.sendText(SCREENSHOT_PROMPT)) throw new Error("Live 尚未連線完成，請稍候再試。");
    state.transcript.addCommitted("user", "（上傳了一張截圖）");
    renderTranscript();
    toast("截圖已送出。");
  } catch (error) {
    toast(`無法上傳截圖：${error.message}`, true);
  } finally {
    state.screenshotBusy = false;
    renderControls();
  }
}

function sendText(event) {
  event.preventDefault();
  const text = elements.textInput.value.trim();
  if (!text) return;
  if (!state.session?.sendText(text)) return toast("Live 尚未連線完成，請稍候。", true);
  state.transcript.addCommitted("user", text);
  elements.textInput.value = "";
  renderTranscript();
  renderControls();
}

function handleTextInputKeydown(event) {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (event.ctrlKey) {
    elements.textInput.setRangeText(
      "\n",
      elements.textInput.selectionStart,
      elements.textInput.selectionEnd,
      "end",
    );
    return;
  }
  elements.composer.requestSubmit();
}

async function monitorMicrophonePermission() {
  if (!navigator.permissions?.query) {
    renderMicrophonePermission("unknown");
    return "unknown";
  }
  try {
    if (!microphonePermissionStatus) {
      microphonePermissionStatus = await navigator.permissions.query({ name: "microphone" });
      microphonePermissionStatus.addEventListener("change", () => {
        renderMicrophonePermission(microphonePermissionStatus.state);
      });
    }
    renderMicrophonePermission(microphonePermissionStatus.state);
    return microphonePermissionStatus.state;
  } catch {
    renderMicrophonePermission("unknown");
    return "unknown";
  }
}

function renderMicrophonePermission(permissionState) {
  if (state.settings.textOnly) {
    elements.microphonePermissionTitle.textContent = "目前使用文字模式";
    elements.microphonePermissionText.textContent = "不會開啟麥克風；模型語音回覆仍會正常播放。";
    elements.microphoneNotice.className = "microphone-notice is-text-only";
    return;
  }
  const copy = {
    granted: ["麥克風權限已開啟", "開始對談後即可直接說話，也可以隨時靜音。"],
    denied: ["麥克風權限已封鎖", "請到 iPad「設定 → Safari → 麥克風」或在網址列的「大小」選單允許，才能開始語音對談。"],
    prompt: ["開始前請允許麥克風", "首次開始對談時，請在 Safari 的提示中選擇「允許」。"],
    unknown: ["開始前請確認麥克風", "Safari 需要麥克風權限才能進行 Live 語音對談。"],
  };
  const [title, detail] = copy[permissionState] || copy.unknown;
  elements.microphonePermissionTitle.textContent = title;
  elements.microphonePermissionText.textContent = detail;
  elements.microphoneNotice.className = `microphone-notice ${permissionState === "denied" ? "is-denied" : permissionState === "granted" ? "is-granted" : ""}`;
}

function handleYoutubeAnalysisEvent(event) {
  handleToolEvent({ ...event, name: "analyze_youtube_video" });
}

function handleToolEvent(event) {
  if (!event?.id) return;
  state.tools.set(event.id, event);
  while (state.tools.size > 8) state.tools.delete(state.tools.keys().next().value);
  renderTools();
}

function handleRepeatedReply(report) {
  state.repeatedReplies.push(report);
  if (state.repeatedReplies.length > 30) state.repeatedReplies.shift();
  renderRepeatedReplies();
  if (describeRepeatedReply(report).duplicate) toast(report.removed ? "已移除一段重複回覆。" : "偵測到重複回覆，未能移除。");
}

function renderRepeatedReplies() {
  const reports = state.repeatedReplies.map((report) => ({ ...report, ...describeRepeatedReply(report) }));
  const duplicates = reports.filter((report) => report.duplicate).length;
  elements.repeatFeedState.textContent = reports.length ? `重複 ${duplicates} 次／共 ${reports.length} 筆` : "尚未偵測到";
  elements.repeatItems.replaceChildren(...reports.reverse().map((report) => {
    const item = document.createElement("div");
    item.className = "tool-item";
    const title = document.createElement("strong");
    title.textContent = `${new Date(report.at).toLocaleTimeString("zh-TW", { hour12: false })} ${report.title}`;
    const detail = document.createElement("div");
    detail.textContent = report.detail;
    const preview = document.createElement("div");
    preview.textContent = `「${report.preview}」`;
    item.append(title, detail, preview);
    return item;
  }));
}

// 工具失敗時回傳給模型的訊息；CORS 失敗改成明確說明。
function toolErrorMessage(error) {
  return describeCorsError(error) || friendlyApiError(error);
}

function createSearchToolHandlers(tavilyApiKey) {
  return {
    [WEB_SEARCH_FUNCTION_DECLARATION.name]: async ({ call, signal }) => {
      const query = typeof call.args?.query === "string" ? call.args.query.trim() : "";
      try {
        const result = await runWebSearch(query, {
          tavilyApiKey,
          topic: call.args?.topic,
          timeRange: call.args?.time_range,
          signal,
        });
        return { response: { result: result.answer, sources: result.sources }, scheduling: "WHEN_IDLE" };
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error(toolErrorMessage(error));
      }
    },
  };
}

function createPlaceToolHandlers() {
  return {
    [FIND_PLACE_TOOL_NAME]: async ({ call, signal }) => {
      const { mapsApiKey, mapsUseLocation } = state.settings;
      const location = mapsUseLocation ? await getCurrentLocation() : null;
      if (signal.aborted) return { response: { result: "工具已取消。" }, scheduling: "SILENT" };
      try {
        const { places, text } = await runPlaceSearch(call.args?.query, { apiKey: mapsApiKey, location, signal });
        return { response: { result: text, places }, scheduling: "WHEN_IDLE" };
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error(toolErrorMessage(error));
      }
    },
  };
}

function renderMemoryList() {
  const budget = Number(elements.settingsMemoryBudget.value) || state.settings.companionMemoryBudgetTokens;
  const used = state.memories.reduce((sum, memory) => sum + estimateTokens(memory.content), 0);
  const paused = !elements.settingsMemoryEnabled.checked;
  elements.memoryUsage.textContent = `${state.memories.length} 條 · 約 ${used.toLocaleString()} / ${budget.toLocaleString()} tokens${paused ? " · 已暫停" : ""}`;
  elements.memoryUsage.classList.toggle("is-over-budget", used > budget);
  elements.memoryList.replaceChildren();

  if (!state.memories.length) {
    const empty = document.createElement("p");
    empty.className = "memory-empty";
    empty.textContent = "還沒有留下記憶。你可以手動新增，或在陪伴對談結束後交給小書僮整理。";
    elements.memoryList.appendChild(empty);
    return;
  }

  const memories = [...state.memories].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const memory of memories) {
    const item = document.createElement("article");
    item.className = "memory-item";
    item.dataset.memoryId = memory.id;

    const textarea = document.createElement("textarea");
    textarea.maxLength = 4000;
    textarea.rows = 3;
    textarea.value = memory.content;
    textarea.setAttribute("aria-label", "記憶內容");

    const meta = document.createElement("div");
    meta.className = "memory-meta";
    const lock = document.createElement("label");
    lock.className = "memory-lock-toggle";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = memory.locked;
    lock.append(checkbox, document.createTextNode(" 鎖定"));

    const updated = document.createElement("span");
    updated.textContent = `${new Date(memory.updatedAt).toLocaleDateString("zh-TW")} · 約 ${estimateTokens(memory.content)} tokens`;

    const actions = document.createElement("div");
    actions.className = "memory-item-actions";
    const save = document.createElement("button");
    save.type = "button";
    save.dataset.memoryAction = "save";
    save.textContent = "儲存";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.memoryAction = "delete";
    remove.textContent = "刪除";
    actions.append(save, remove);
    meta.append(lock, updated, actions);
    item.append(textarea, meta);
    elements.memoryList.appendChild(item);
  }
}

async function openHistory() {
  state.history = await loadHistory();
  elements.historySearchInput.value = state.historyQuery;
  renderHistoryList();
  if (!elements.historyDialog.open) elements.historyDialog.showModal();
}

function closeHistory() {
  elements.historyDialog.close();
}

function renderHistoryList() {
  elements.deleteAllHistoryButton.disabled = !state.history.length || state.ending;
  const entries = state.history
    .filter((entry) => matchesHistorySearch(entry, state.historyQuery))
    .sort((a, b) => b.endedAt - a.endedAt);

  elements.historyList.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = state.history.length
      ? "沒有符合搜尋條件的歷史紀錄。"
      : "還沒有任何歷史紀錄。結束一場對談後會自動保存在這裡。";
    elements.historyList.appendChild(empty);
    return;
  }

  for (const entry of entries) {
    elements.historyList.appendChild(buildHistoryItem(entry));
  }
}

function buildHistoryItem(entry) {
  const item = document.createElement("article");
  item.className = "history-item";
  item.dataset.historyId = entry.id;

  const head = document.createElement("div");
  head.className = "history-item-head";
  const badge = document.createElement("span");
  badge.className = `history-badge ${entry.mode === "companion" ? "is-companion" : ""}`;
  badge.textContent = entry.mode === "companion" ? "陪伴" : "閱讀";
  const title = document.createElement("strong");
  title.className = "history-item-title";
  title.textContent = deriveHistoryTitle(entry);
  head.append(badge, title);

  const preview = document.createElement("p");
  preview.className = "history-item-preview";
  const firstLine = entry.transcript.find((line) => line.role === "user") || entry.transcript[0];
  preview.textContent = excerpt(firstLine?.text || "", 160);

  const details = document.createElement("details");
  details.className = "history-item-details";
  const summary = document.createElement("summary");
  summary.textContent = "展開完整逐字稿";
  const transcriptBox = document.createElement("div");
  transcriptBox.className = "history-transcript";
  for (const line of entry.transcript) {
    const row = document.createElement("div");
    row.className = `transcript-line ${line.role === "model" ? "is-model" : ""}`;
    const label = document.createElement("strong");
    label.textContent = line.role === "model" ? "小書僮" : "你";
    const text = document.createElement("p");
    text.textContent = line.text;
    row.append(label, text);
    transcriptBox.appendChild(row);
  }
  details.append(summary, transcriptBox);

  const meta = document.createElement("div");
  meta.className = "memory-meta";
  const pin = document.createElement("label");
  pin.className = "memory-lock-toggle";
  const pinCheckbox = document.createElement("input");
  pinCheckbox.type = "checkbox";
  pinCheckbox.checked = entry.pinned;
  pinCheckbox.dataset.historyPin = "true";
  pin.append(pinCheckbox, document.createTextNode(" 釘選"));

  const time = document.createElement("span");
  time.textContent = new Date(entry.endedAt).toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" });

  const actions = document.createElement("div");
  actions.className = "memory-item-actions";
  const exportButton = document.createElement("button");
  exportButton.type = "button";
  exportButton.dataset.historyAction = "export";
  exportButton.textContent = "匯出";
  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.dataset.historyAction = "delete";
  deleteButton.textContent = "刪除";
  actions.append(exportButton, deleteButton);
  meta.append(pin, time, actions);

  item.append(head, preview, details, meta);
  return item;
}

async function handleHistoryListChange(event) {
  const checkbox = event.target.closest("input[data-history-pin]");
  if (!checkbox) return;
  const item = checkbox.closest("[data-history-id]");
  const id = item?.dataset.historyId;
  if (!id) return;
  state.history = await saveHistory(
    state.history.map((entry) => (entry.id === id ? { ...entry, pinned: checkbox.checked } : entry)),
  );
}

async function handleHistoryListClick(event) {
  const button = event.target.closest("button[data-history-action]");
  if (!button) return;
  const item = button.closest("[data-history-id]");
  const entry = state.history.find((candidate) => candidate.id === item?.dataset.historyId);
  if (!entry) return;

  if (button.dataset.historyAction === "export") {
    downloadMarkdown(historyFileName(entry), exportHistoryToMarkdown(entry));
    return;
  }

  if (button.dataset.historyAction === "delete") {
    if (!confirm("確定要刪除這筆歷史紀錄嗎？")) return;
    state.history = await saveHistory(state.history.filter((candidate) => candidate.id !== entry.id));
    renderHistoryList();
    toast("歷史紀錄已刪除。 ");
  }
}

async function deleteAllHistory() {
  if (!state.history.length || state.ending) return;
  if (!confirm(`確定要刪除全部 ${state.history.length} 筆歷史紀錄嗎？包含已釘選及搜尋結果以外的紀錄，刪除後無法復原。正在進行的對話仍會在結束時另存新紀錄。`)) return;
  elements.deleteAllHistoryButton.disabled = true;
  try {
    state.history = await saveHistory([]);
    state.historyQuery = "";
    elements.historySearchInput.value = "";
    toast("已刪除全部歷史紀錄。");
  } catch (error) {
    toast(`刪除歷史紀錄失敗：${error.message}`, true);
  } finally {
    renderHistoryList();
  }
}

function exportAllHistory() {
  if (!state.history.length) return toast("目前沒有歷史紀錄可以匯出。", true);
  downloadMarkdown("pageask-history.md", exportHistoryListToMarkdown([...state.history].sort((a, b) => b.endedAt - a.endedAt)));
}

function downloadMarkdown(filename, content) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function historyFileName(entry) {
  const date = new Date(entry.startedAt).toISOString().slice(0, 10);
  return `pageask-${date}-${entry.id}.md`;
}

function renderMode() {
  const mode = state.activeMode || state.settings.conversationMode;
  const locked = state.started || state.ending || state.memoryProcessing;
  const companion = mode === "companion";
  elements.readingModeButton.classList.toggle("is-active", !companion);
  elements.companionModeButton.classList.toggle("is-active", companion);
  elements.readingModeButton.setAttribute("aria-pressed", String(!companion));
  elements.companionModeButton.setAttribute("aria-pressed", String(companion));
  elements.readingModeButton.disabled = locked;
  elements.companionModeButton.disabled = locked;
  elements.sourceSection.classList.toggle("is-hidden", companion);
  elements.conversationHeading.textContent = companion ? "陪伴對談" : "即時對談";
  elements.startButton.textContent = companion ? "開始陪伴" : "開始對談";
}

function renderAll() {
  renderMode();
  renderSource();
  renderControls();
  renderTranscript();
  renderTools();
  renderStatus();
}

function renderSource() {
  const source = state.source;
  elements.sourceDetailsButton.disabled = !source;
  elements.sourceSummaryTitle.textContent = source ? source.title : "加入一份閱讀來源";
  elements.sourceDetailsButton.title = source ? `${source.title} — 查看來源` : "貼上來源、輸入網址或選擇檔案";
  elements.sourceCard.classList.toggle("is-empty", !source);
  if (!source) {
    elements.sourceState.textContent = "尚未加入";
    elements.sourceKind.textContent = "等待資料";
    elements.sourceTitle.textContent = "選一段真正想讀懂的內容";
    elements.sourcePreview.textContent = "用捷徑或 Userscript 複製網頁內容後按「貼上閱讀來源」，也可以輸入網址或選擇 PDF 與文字檔。";
    elements.sourceLink.classList.add("is-hidden");
    elements.sourceWarning.classList.add("is-hidden");
    return;
  }
  const kindLabels = { "web-selection": "網頁反白", "web-block": "網頁區塊", "web-page": "網頁全文", file: "本機檔案" };
  const retainedTokens = Number.isFinite(source.retainedTokens)
    ? source.retainedTokens
    : estimateSourceTokens(source.text);
  const originalTokens = Number.isFinite(source.originalTokens)
    ? source.originalTokens
    : estimateSourceTokens(source.text);
  const tokenWarning = source.tokenWarning || retainedTokens >= SOURCE_TOKEN_WARNING_TOKENS;
  elements.sourceState.textContent = `${source.retainedChars.toLocaleString()} 字 · 約 ${retainedTokens.toLocaleString()} tokens${source.truncated ? " · 已截斷" : ""}`;
  elements.sourceKind.textContent = kindLabels[source.kind] || "參考來源";
  elements.sourceTitle.textContent = source.title;
  elements.sourcePreview.textContent = excerpt(source.text, 220);
  if (source.url) {
    elements.sourceLink.href = source.url;
    elements.sourceLink.classList.remove("is-hidden");
  } else {
    elements.sourceLink.removeAttribute("href");
    elements.sourceLink.classList.add("is-hidden");
  }
  if (source.truncated || tokenWarning) {
    elements.sourceWarning.textContent = source.truncated
      ? `原始內容約 ${originalTokens.toLocaleString()} tokens，已保留前 ${retainedTokens.toLocaleString()} tokens（${source.retainedChars.toLocaleString()} 字）。`
      : `來源約 ${retainedTokens.toLocaleString()} tokens，已接近 Live 對談建議上限。`;
    elements.sourceWarning.classList.remove("is-hidden");
  } else {
    elements.sourceWarning.classList.add("is-hidden");
  }
}

function renderControls() {
  const controlsLocked = state.started || state.ending || state.memoryProcessing;
  const requiresSource = state.settings.conversationMode === "reading";
  const textOnly = state.settings.textOnly;
  elements.pasteSourceButton.disabled = state.ending || state.memoryProcessing;
  elements.urlSourceButton.disabled = state.ending || state.memoryProcessing;
  elements.uploadButton.disabled = state.ending || state.memoryProcessing;
  elements.clearSourceButton.disabled = !state.source || state.ending || state.memoryProcessing || Boolean(sourceBusyLabel);
  renderSourceMenu();
  elements.sourceMindmapButton.classList.toggle("is-hidden", !state.source);
  elements.sourceMindmapButton.disabled = state.ending || state.memoryProcessing;
  elements.startButton.disabled = controlsLocked || (requiresSource && !state.source);
  elements.settingsTextOnly.disabled = controlsLocked;
  elements.muteButton.disabled = !state.started || state.ending || !state.microphoneActive;
  elements.muteButton.classList.toggle("is-hidden", textOnly);
  elements.callActions.classList.toggle("is-text-only", textOnly);
  // 未連線時只顯示開始鍵；連線後隱藏開始鍵，只留通話 icon 與結束鍵。
  elements.callActions.classList.toggle("is-idle", !(state.started || state.ending));
  elements.endButton.disabled = !state.started || state.ending;
  setIconButton(elements.muteButton, state.muted ? "開啟麥克風" : "麥克風靜音", state.muted ? "mic-off" : "mic");
  const videoBlocked = !state.started || state.ending || state.status === "connecting" || state.status === "permission";
  // 上傳截圖必須已連線（sendVideoFrame 要 session ready）。
  elements.screenshotButton.disabled = videoBlocked || state.status === "reconnecting" || state.screenshotBusy;
  for (const [button, kind, idle, active] of [
    [elements.screenShareButton, "screen", "分享畫面", "停止分享"],
    [elements.cameraButton, "camera", "開鏡頭", "關鏡頭"],
  ]) {
    const on = state.videoKind === kind;
    button.disabled = !on && videoBlocked;
    button.classList.toggle("is-sharing", on);
    button.setAttribute("aria-pressed", String(on));
    setIconButton(button, on ? active : idle);
  }
  const canType = state.started && state.status !== "connecting" && state.status !== "permission" && state.status !== "reconnecting";
  elements.textInput.disabled = !canType;
  elements.sendButton.disabled = !canType || !elements.textInput.value.trim();
}

function setIconButton(button, label, icon) {
  button.setAttribute("aria-label", label);
  button.title = label;
  if (icon) button.querySelector("use").setAttribute("href", `#icon-${icon}`);
}

function renderStatus() {
  elements.connectionText.textContent = connectionLabel(state.status);
  elements.connectionPill.className = `connection-pill ${state.status === "listening" ? "is-live" : state.status === "speaking" ? "is-speaking" : state.status === "failed" ? "is-error" : ""}`;
  elements.voiceStage.className = `voice-stage ${state.status === "listening" ? "is-listening" : state.status === "speaking" ? "is-speaking" : ""}`;
}

function renderTranscript() {
  elements.captionText.classList.toggle("is-hidden", !state.settings.showCaption);
  const lines = state.transcript.preview();
  const latest = lines.at(-1);
  const caption = latest?.text || "";
  if (elements.captionText.textContent !== caption) {
    elements.captionText.textContent = caption;
    elements.captionText.scrollTop = elements.captionText.scrollHeight;
  }
  elements.transcriptMindmapButton.disabled = !lines.length;
  if (!elements.transcriptDialog.open) return;
  if (!lines.length) {
    if (elements.transcriptEmpty.parentElement !== elements.transcript) {
      while (elements.transcript.firstChild) elements.transcript.firstChild.remove();
      elements.transcript.append(elements.transcriptEmpty);
    }
    const copy = elements.transcriptEmpty.querySelector("p");
    const companion = (state.activeMode || state.settings.conversationMode) === "companion";
    copy.textContent = companion && state.settings.companionMemoryEnabled
      ? "逐字稿會用於會後整理長期記憶，並保存一份到歷史紀錄；對談中途離開 App 時會先存成草稿，下次開啟可以選擇保存。"
      : "開始後，你和 小書僮 的即時字幕會留在這裡；按下「結束」後會保存到歷史紀錄，對談中途離開 App 時會先存成草稿。";
    return;
  }

  elements.transcriptEmpty.remove();
  for (const [index, line] of lines.entries()) {
    const isModel = line.role === "model";
    let row = elements.transcript.children[index];
    if (!row) {
      row = document.createElement("div");
      row.append(document.createElement("strong"), document.createElement("p"));
      elements.transcript.append(row);
    }
    row.className = `transcript-line ${isModel ? "is-model" : ""}`;
    const [label, text] = row.children;
    const speaker = isModel ? "小書僮" : "你";
    if (label.textContent !== speaker) label.textContent = speaker;
    if (text.textContent !== line.text) text.textContent = line.text;
  }
  while (elements.transcript.children.length > lines.length) elements.transcript.lastElementChild.remove();
  if (followTranscript) elements.transcript.scrollTop = elements.transcript.scrollHeight;
  elements.latestTranscriptButton.classList.toggle("is-hidden", followTranscript);
}

function scheduleTranscriptRender() {
  if (transcriptRenderPending) return;
  transcriptRenderPending = true;
  requestAnimationFrame(() => {
    transcriptRenderPending = false;
    renderTranscript();
  });
}

function renderTools() {
  const events = [...state.tools.values()];
  elements.transcriptButton.textContent = events.length ? `逐字稿 · ${events.length} 項工具結果 ↗` : "逐字稿 ↗";
  elements.toolFeed.classList.toggle("is-hidden", events.length === 0);
  const loading = events.some((event) => event.status === "loading");
  elements.toolFeedState.textContent = loading ? "查詢中…" : `${events.length} 項結果`;
  elements.toolItems.replaceChildren();
  for (const event of events) {
    const item = event.name === "analyze_youtube_video"
      ? renderYoutubeToolItem(event)
      : event.name === "search_web"
        ? renderWebSearchToolItem(event)
        : event.name === FIND_PLACE_TOOL_NAME
          ? renderPlaceToolItem(event)
          : renderGenericToolItem(event);
    elements.toolItems.appendChild(item);
  }
}

function renderGenericToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = `${event.name === MINDMAP_TOOL_NAME ? "心智圖" : event.name || "工具"} · ${event.status === "loading" ? "執行中" : event.status === "complete" ? "完成" : "失敗"}`;
  const detail = document.createElement("span");
  detail.textContent = event.error || "";
  item.append(title, detail);
  return item;
}

function renderWebSearchToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = event.status === "loading" ? "正在搜尋網路…" : event.status === "complete" ? "查詢完成" : "查詢失敗";
  const query = document.createElement("span");
  query.textContent = event.args?.query || event.query || event.error || "未提供查詢內容";
  item.append(title, query);
  if (event.result?.sources?.length) {
    const links = document.createElement("div");
    links.className = "tool-sources";
    for (const source of event.result.sources) {
      const anchor = document.createElement("a");
      anchor.href = source.url;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      anchor.textContent = excerpt(source.title, 28);
      links.appendChild(anchor);
    }
    item.appendChild(links);
  }
  return item;
}

function renderPlaceToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = event.status === "loading" ? "正在查詢地圖…" : event.status === "complete" ? "地圖查詢完成" : "地圖查詢失敗";
  const query = document.createElement("span");
  query.textContent = event.error || event.args?.query || "未提供查詢內容";
  item.append(title, query);
  const places = event.result?.places;
  if (Array.isArray(places) && places.length) {
    for (const place of places) {
      const row = document.createElement("div");
      row.className = "tool-place";
      const name = place.mapsUrl ? document.createElement("a") : document.createElement("strong");
      name.textContent = place.name || "（未命名）";
      if (place.mapsUrl) {
        name.href = place.mapsUrl;
        name.target = "_blank";
        name.rel = "noopener";
      }
      const detail = document.createElement("span");
      detail.textContent = [
        place.address,
        place.rating != null ? `評分 ${place.rating}${place.ratingCount != null ? `（${place.ratingCount}）` : ""}` : "",
        place.openNow == null ? "" : place.openNow ? "營業中" : "目前休息",
      ].filter(Boolean).join(" · ");
      row.append(name, detail);
      item.appendChild(row);
    }
  }
  if (event.status === "complete") {
    const attribution = document.createElement("span");
    attribution.className = "tool-attribution";
    attribution.textContent = "資料來源：Google Maps";
    item.appendChild(attribution);
  }
  return item;
}

function renderYoutubeToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = event.status === "loading" ? "正在分析 YouTube 影片…" : event.status === "complete" ? "影片分析完成" : "影片分析失敗";
  const detail = document.createElement("span");
  detail.textContent = event.error || event.question || "整體摘要";
  item.append(title, detail);
  if (event.url) {
    const links = document.createElement("div");
    links.className = "tool-sources";
    const anchor = document.createElement("a");
    anchor.href = event.url;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    anchor.textContent = excerpt(event.url, 28);
    links.appendChild(anchor);
    item.appendChild(links);
  }
  return item;
}

function setStatus(status) {
  state.status = status;
  const avatarState = status === "speaking"
    ? "speaking"
    : status === "listening"
      ? "listening"
      : status === "connecting" || status === "reconnecting" || status === "permission" || status === "thinking"
        ? "thinking"
        : status === "failed"
          ? "interrupted"
          : "idle";
  avatarStateMachine.set(avatarState);
  avatarController?.setState(avatarState);
  renderStatus();
  renderControls();
}

function connectionLabel(status) {
  return ({
    ready: "準備中", permission: "等待授權", connecting: "連線中", reconnecting: "重新連線中",
    listening: "已連線", thinking: "思考中", speaking: "回答中", "processing-memory": "整理中", failed: "錯誤", stopped: "已結束",
  })[status] || status;
}

function setBusy(button, busy, label) {
  if (!button.dataset.label) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? label : button.dataset.label;
  // 選單收起後看不到項目本身，進度改顯示在「加入／更換來源」按鈕上。
  if (elements.sourceMenuList.contains(button)) {
    sourceBusyLabel = busy ? label : "";
    renderControls();
  }
}

// 沒有來源時只有「加入來源」；已有來源時顯示「更換來源」與「移除來源」。
function renderSourceMenu() {
  const hasSource = Boolean(state.source);
  elements.sourceActions.classList.toggle("has-source", hasSource);
  elements.clearSourceButton.classList.toggle("is-hidden", !hasSource);
  elements.sourceMenuButton.textContent = sourceBusyLabel || (hasSource ? "更換來源" : "加入來源");
  elements.sourceMenuButton.disabled = Boolean(sourceBusyLabel) || state.ending || state.memoryProcessing;
}

function toast(message, isError = false) {
  const item = document.createElement("div");
  item.className = `toast ${isError ? "is-error" : ""}`;
  item.textContent = message;
  elements.toastRegion.appendChild(item);
  setTimeout(() => item.remove(), 4300);
}

// ---- 生命週期：前景／背景、音訊恢復、逐字稿草稿 ----------------------------------------
const RECONNECT_AFTER_HIDDEN_MS = 8000;
let audioRetryArmed = false;
let draftQueue = Promise.resolve();

function handleAudioStateChange(contextState) {
  if (!state.started || contextState === "running" || contextState === "closed") return;
  // 背景中被系統中斷是正常的；回到前景才恢復。
  if (document.visibilityState === "visible") void ensureAudioRunning();
}

async function ensureAudioRunning() {
  const audio = state.audio;
  if (!audio || await audio.resume()) return;
  // 來電或 Siri 之後，Safari 可能要求再次的使用者手勢才能恢復。
  if (audioRetryArmed) return;
  audioRetryArmed = true;
  toast("音訊被系統暫停了，點一下畫面即可恢復。", true);
  document.addEventListener("pointerdown", async () => {
    audioRetryArmed = false;
    await state.audio?.resume();
  }, { once: true, capture: true });
}

async function handleForeground(hiddenMs) {
  if (state.updateReady && !state.started) showUpdateBar();
  if (!state.started || state.ending || !state.session) return;
  await ensureAudioRunning();
  if (state.microphoneActive && state.audio?.microphoneEnded()) {
    try {
      await state.audio.reacquireMicrophone();
    } catch (error) {
      toast(`麥克風無法恢復：${ipadErrorMessage(error)}`, true);
    }
  }
  // 背景久了 WebSocket 多半已經失效，即使 readyState 看起來還是 OPEN 也重新連線。
  const force = state.needsResume || hiddenMs >= RECONNECT_AFTER_HIDDEN_MS;
  state.needsResume = false;
  if (state.session?.resume({ force })) setStatus("reconnecting");
}

function saveTranscriptDraft() {
  if (!state.started) return draftQueue;
  const draft = buildTranscriptDraft({
    mode: state.activeMode,
    sourceTitle: state.sessionSources[0]?.title,
    startedAt: state.sessionStartedAt,
    lines: state.transcript.preview(),
  });
  if (!draft) return draftQueue;
  // 寫入排隊執行，避免結束對談後才落地的舊草稿復活。
  draftQueue = draftQueue.then(() => draftStore.save(draft)).catch(() => {});
  return draftQueue;
}

async function checkRecoveryDraft() {
  const draft = await draftStore.load().catch(() => null);
  if (!draft || state.started) return;
  state.recoveryDraft = draft;
  elements.recoveryBar.classList.remove("is-hidden");
}

async function saveRecoveredDraft() {
  const draft = state.recoveryDraft;
  if (!draft) return;
  elements.recoverSaveButton.disabled = true;
  try {
    const { history } = addHistoryEntry(state.history, createHistoryEntry(draftToHistoryInput(draft)));
    state.history = await saveHistory(history);
    await draftStore.clear();
    state.recoveryDraft = null;
    elements.recoveryBar.classList.add("is-hidden");
    toast("已把上次的對談存進歷史紀錄。");
  } catch (error) {
    toast(`儲存失敗：${error.message}`, true);
  } finally {
    elements.recoverSaveButton.disabled = false;
  }
}

async function discardRecoveredDraft() {
  await draftStore.clear().catch(() => {});
  state.recoveryDraft = null;
  elements.recoveryBar.classList.add("is-hidden");
}

function showUpdateBar() {
  state.updateReady = true;
  if (state.started || state.ending) return;
  elements.updateBar.classList.remove("is-hidden");
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  // 第一次安裝時 SW 也會 claim 頁面（controllerchange），那不是更新。
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) showUpdateBar();
  });
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

// 螢幕鍵盤：visualViewport 縮小時，用 --keyboard-offset 把整個工作區的底部抬到鍵盤上方。
function watchKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    const offset = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
    document.documentElement.style.setProperty("--keyboard-offset", `${offset}px`);
    document.documentElement.classList.toggle("keyboard-open", offset > 80);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
}

// 依功能偵測調整 UI（不看 user agent）。
function renderPlatform() {
  elements.screenShareButton.classList.toggle("is-hidden", !capabilities.displayMedia);
  elements.storageWarningBar.classList.toggle("is-hidden", storagePersistent);
  if (!capabilities.wakeLock) {
    elements.settingsKeepAwake.disabled = true;
    elements.settingsKeepAwakeHint.textContent = "這台裝置的瀏覽器不支援螢幕喚醒鎖。請到 iPad「設定 → 螢幕顯示與亮度 → 自動鎖定」改為較長時間或「永不」。";
  }
}
