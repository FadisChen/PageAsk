import { BrowserAudioEngine } from "./js/audio.js";
import { AvatarStateMachine } from "./js/avatar/state-machine.js";
import { LipSyncAnalyzer } from "./js/avatar/lip-sync.js";
import { TrueManAvatarController } from "./js/avatar/true-man-avatar-controller.js";
import { VrmAvatarController } from "./js/avatar/vrm-avatar-controller.js";
import {
  BROWSER_TOOL_DECLARATIONS,
  BROWSER_TOOL_ORIGINS,
  BROWSER_TOOL_PERMISSIONS,
  BROWSER_TOOL_SYSTEM_INSTRUCTION,
  PAGE_ACCESS_PERMISSIONS,
  isMutatingBrowserTool,
} from "./js/browser-tools.js";
import {
  AUXILIARY_MODEL,
  DEFAULT_COMPANION_SYSTEM_PROMPT,
  DEFAULT_LIVE_MODEL,
  MESSAGE_TYPES,
  SOURCE_KEY,
  SOURCE_TOKEN_WARNING_TOKENS,
  VOICES,
} from "./js/constants.js";
import { parseSourceFile } from "./js/file-parser.js";
import { setupSourceMenu } from "./js/source-menu.js";
import {
  buildCompanionSystemInstruction,
  buildSystemInstruction,
  checkRequiredModels,
  checkTavilyKey,
  friendlyApiError,
  LiveSession,
  probeLiveModel,
} from "./js/gemini.js";
import {
  addHistoryEntry,
  createHistoryEntry,
  deriveHistoryTitle,
  exportHistoryListToMarkdown,
  excerpt,
  exportHistoryToMarkdown,
  matchesHistorySearch,
} from "./js/history.js";
import { fitMemoriesToBudget, processCompanionMemory } from "./js/memory.js";
import { createCameraSource, createScreenSource } from "./js/screen-share.js";
import { createActiveSource, estimateSourceTokens } from "./js/source.js";
import {
  createSourceToolHandlers,
  isSourceTool,
  SOURCE_TOOL_DECLARATIONS,
  SOURCE_TOOL_SYSTEM_INSTRUCTION,
  sourceToolLabel,
  summarizeSourceToolEvent,
} from "./js/source-reader.js";
import { describeSourceMetadata } from "./js/page-metadata.js";
import {
  describeFillPreview,
  FORM_TOOL_DECLARATIONS,
  FORM_TOOL_NAMES,
  FORM_TOOL_SYSTEM_INSTRUCTION,
  isFormTool,
  normalizeFillArgs,
  summarizeFormToolEvent,
} from "./js/form-tools.js";
import {
  cleanModelId,
  createMemory,
  clearSource,
  estimateTokens,
  loadHistory,
  loadMemories,
  loadSettings,
  loadSource,
  saveHistory,
  saveMemories,
  saveSettings,
  saveSource,
  updateMemory,
} from "./js/storage.js";
import {
  FIND_PLACE_TOOL_NAME,
  buildFindPlaceDeclaration,
  buildFindPlaceRules,
  checkMapsKey,
  getCurrentLocation,
  runPlaceSearch,
} from "./js/places.js";
import { mergePartial } from "./js/transcript.js";

if (globalThis.pdfjsLib?.GlobalWorkerOptions) {
  globalThis.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.js");
}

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
  "settingsButton", "historyButton", "readingModeButton", "companionModeButton",
  "sourceSection", "sourceState", "sourceCard", "sourceKind", "sourceTitle", "sourcePreview",
  "sourceLink", "sourceWarning", "pageButton", "pickBlockButton", "uploadButton", "fileInput", "clearSourceButton",
  "sourceActions", "sourceMenuButton", "sourceMenuList",
  "conversationHeading", "connectionPill", "connectionText", "voiceStage", "levelBar", "avatarCanvas", "trueManAvatarCanvas", "avatarFallback",
  "enableBrowserToolsButton",
  "sourceDetailsButton", "sourceSummaryTitle", "sourceDialog", "sourceCloseButton",
  "captionText", "transcriptButton", "transcriptDialog", "transcriptCloseButton", "latestTranscriptButton",
  "callActions", "startButton", "muteButton", "screenShareButton", "cameraButton", "cameraPreview", "openCameraSettingsButton", "endButton", "transcript", "transcriptEmpty",
  "toolFeed", "toolFeedState", "toolItems", "toolConfirmation", "confirmationCount", "confirmationItems", "composer", "textInput", "toastRegion",
  "microphoneNotice", "microphonePermissionTitle", "microphonePermissionText", "openMicrophoneSettingsButton",
  "settingsDialog", "panelSettingsForm", "settingsCloseButton", "settingsCancelButton",
  "settingsApiKey", "settingsToggleKeyButton", "settingsTavilyKey", "settingsToggleTavilyKeyButton",
  "settingsMapsKey", "settingsToggleMapsKeyButton", "settingsMapsUseLocation",
  "settingsVoiceName", "settingsAuxiliaryModel", "settingsTrueManMode", "settingsShowCaption", "settingsProactiveVideo", "settingsTextOnly", "settingsTestButton", "settingsTestStatus",
  "settingsCompanionPrompt", "settingsResetPromptButton", "settingsMemoryEnabled", "settingsMemoryBudget",
  "memoryUsage", "newMemoryButton", "newMemoryEditor", "newMemoryContent", "newMemoryLocked",
  "saveNewMemoryButton", "cancelNewMemoryButton", "memoryList",
  "historyDialog", "historyCloseButton", "historySearchInput", "exportAllHistoryButton", "deleteAllHistoryButton", "historyList",
].map((id) => [id, document.getElementById(id)]));

let microphonePermissionStatus = null;
let transcriptRenderPending = false;
let followTranscript = true;
let avatarController = null;
let avatarControllerMode = null;
let avatarLoadToken = 0;
let avatarSwitching = false;
let lipSync = null;
let avatarFrameTime = performance.now();
let avatarPendingDelta = 0;
const AVATAR_IDLE_FRAME_SECONDS = 1 / 20;
const avatarStateMachine = new AvatarStateMachine();
const pendingConfirmations = new Map();

let sourceBusyLabel = "";

const state = {
  settings: await loadSettings(),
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
  browserToolsGranted: false,
  historyQuery: "",
  sessionStartedAt: null,
};

renderAll();
void initializeAvatar();
void refreshBrowserToolPermission();

function populateVoiceOptions(select) {
  for (const voice of VOICES) {
    const option = document.createElement("option");
    option.value = voice;
    option.textContent = voice;
    select.appendChild(option);
  }
}

populateVoiceOptions(elements.settingsVoiceName);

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
elements.pageButton.addEventListener("click", useWholePage);
elements.pickBlockButton.addEventListener("click", startBlockPicker);
elements.clearSourceButton.addEventListener("click", clearCurrentSource);
elements.uploadButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", handleFileUpload);
elements.startButton.addEventListener("click", startSession);
elements.muteButton.addEventListener("click", toggleMute);
elements.screenShareButton.addEventListener("click", () => toggleVideoSource("screen"));
elements.cameraButton.addEventListener("click", () => toggleVideoSource("camera"));
elements.openCameraSettingsButton.addEventListener("click", openCameraSettings);
elements.endButton.addEventListener("click", () => endSession());
elements.composer.addEventListener("submit", sendText);
elements.textInput.addEventListener("keydown", handleTextInputKeydown);
elements.openMicrophoneSettingsButton.addEventListener("click", openMicrophoneSettings);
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
for (const dialog of [elements.sourceDialog, elements.transcriptDialog]) {
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
}
elements.enableBrowserToolsButton.addEventListener("click", enableBrowserTools);
elements.confirmationItems.addEventListener("click", handleConfirmationClick);

void monitorMicrophonePermission();

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === MESSAGE_TYPES.BLOCK_PICK_CANCELLED) {
    toast("已取消選取。 ");
  }
});


chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "session" && SOURCE_KEY in changes) {
    applySource(changes[SOURCE_KEY].newValue || null);
  }
});

window.addEventListener("beforeunload", () => {
  state.videoSource?.stop();
  state.session?.stop(false);
  void state.audio?.stop();
  void clearTemporaryContent();
});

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
    toast("已移除目前來源，可以重新選取網頁內容或上傳檔案。");
  } catch (error) {
    toast(`移除來源失敗：${error.message}`, true);
  }
}

async function initializeAvatar() {
  const requestedMode = state.settings.avatarMode;
  try {
    const controller = await prepareAvatarController(requestedMode);
    commitAvatarController(controller, requestedMode);
  } catch (error) {
    console.warn("PageAsk Avatar 初始化失敗：", error.message);
    if (requestedMode !== "vrm") {
      try {
        const fallback = await prepareAvatarController("vrm");
        commitAvatarController(fallback, "vrm");
        state.settings = await saveSettings({ ...state.settings, avatarMode: "vrm" });
        toast("真人模式素材無法載入，已暫時切回 VRM Avatar。", true);
      } catch (fallbackError) {
        console.warn("PageAsk VRM Avatar fallback 失敗：", fallbackError.message);
      }
    }
    if (!avatarController) {
      elements.avatarFallback.classList.remove("is-hidden");
      elements.avatarFallback.querySelector("span:last-child").textContent = "語音模式";
    }
  }
  renderAvatarSurface();
  requestAnimationFrame(updateAvatarFrame);
}

async function prepareAvatarController(mode) {
  const requestToken = ++avatarLoadToken;
  let loadError = null;
  const canvas = mode === "true-man" ? elements.trueManAvatarCanvas : elements.avatarCanvas;
  const controller = mode === "true-man"
    ? new TrueManAvatarController(canvas, {
      onLoading: (progress) => showAvatarLoading(mode, progress, requestToken),
      onError: (error) => { loadError = error; showAvatarError(mode, error, requestToken); },
    })
    : new VrmAvatarController(canvas, {
      onLoading: (progress) => showAvatarLoading(mode, progress, requestToken),
      onError: (error) => { loadError = error; showAvatarError(mode, error, requestToken); },
    });
  const modelUrl = mode === "true-man"
    ? chrome.runtime.getURL("avatars/luna/")
    : chrome.runtime.getURL("avatars/sha.vrm");
  const loaded = await controller.load(modelUrl);
  if (requestToken !== avatarLoadToken) {
    controller.dispose();
    return null;
  }
  if (!loaded) {
    controller.dispose();
    throw loadError || new Error(`${mode === "true-man" ? "真人" : "VRM"} Avatar 載入失敗。`);
  }
  return controller;
}

function commitAvatarController(controller, mode) {
  if (!controller) throw new Error("Avatar controller 建立失敗。");
  const previous = avatarController;
  avatarController = controller;
  avatarControllerMode = mode;
  avatarController.setState(avatarStateMachine.state);
  avatarController.resetAnimation?.();
  avatarPendingDelta = 0;
  renderAvatarSurface();
  avatarController.resize?.();
  elements.avatarFallback.classList.add("is-hidden");
  previous?.dispose();
}

function showAvatarLoading(mode, progress, requestToken) {
  if (requestToken !== avatarLoadToken || avatarController) return;
  elements.avatarFallback.classList.remove("is-hidden");
  const label = mode === "true-man" ? "真人 Avatar" : "Avatar";
  elements.avatarFallback.querySelector("span:last-child").textContent = `${label} ${Math.round(progress * 100)}%`;
}

function showAvatarError(mode, error, requestToken) {
  if (requestToken !== avatarLoadToken || avatarController) return;
  elements.avatarFallback.classList.remove("is-hidden");
  elements.avatarFallback.querySelector("span:last-child").textContent = "Avatar 無法載入";
  console.warn(`PageAsk ${mode === "true-man" ? "真人" : "VRM"} Avatar:`, error.message);
}

// Luna turns toward the pointer and shrinks back when touched; the VRM canvas keeps its own drag controls.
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

async function refreshBrowserToolPermission() {
  try {
    state.browserToolsGranted = await chrome.permissions.contains({ permissions: BROWSER_TOOL_PERMISSIONS });
  } catch {
    state.browserToolsGranted = false;
  }
  renderSurface();
  return state.browserToolsGranted;
}

async function enableBrowserTools() {
  if (state.browserToolsGranted) return toast("瀏覽器工具已啟用。 ");
  setBusy(elements.enableBrowserToolsButton, true, "等待權限…");
  try {
    const granted = await chrome.permissions.request({ permissions: BROWSER_TOOL_PERMISSIONS });
    if (!granted) return toast("未取得瀏覽器工具權限。", true);
    state.browserToolsGranted = true;
    toast("瀏覽器工具已啟用；下一場對談即可使用。 ");
  } catch (error) {
    toast(`權限設定失敗：${error.message}`, true);
  } finally {
    setBusy(elements.enableBrowserToolsButton, false);
    renderSurface();
  }
}

async function ensurePageAccess() {
  const pageAccessGranted = await chrome.permissions.request({ permissions: PAGE_ACCESS_PERMISSIONS, origins: BROWSER_TOOL_ORIGINS });
  if (!pageAccessGranted) throw new Error("需要網頁內容存取權限才能讀取網頁。");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && !/^https?:\/\//i.test(tab.url)) {
    throw new Error("這個 Chrome 內建頁面不允許選取內容，請改用一般網頁。");
  }
}

async function useWholePage() {
  if (state.ending || state.memoryProcessing) return;
  setBusy(elements.pageButton, true, "讀取中…");
  try {
    await ensurePageAccess();
    const response = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.EXTRACT_PAGE });
    if (!response?.ok) throw new Error(response?.error || "無法讀取網頁內容。");
    applySource(response.source);
    toast(response.source.truncated
      ? "整頁內容已載入，超出 Live 來源上限的部分已截斷。"
      : response.source.tokenWarning
        ? "整頁內容已載入，來源較長，可能增加 Live 對談延遲。"
        : "整頁內容已載入。");
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(elements.pageButton, false);
  }
}

async function startBlockPicker() {
  if (state.ending || state.memoryProcessing) return;
  setBusy(elements.pickBlockButton, true, "等待選取…");
  try {
    await ensurePageAccess();
    const response = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.START_BLOCK_PICKER });
    if (!response?.ok) throw new Error(response?.error || "無法啟動網頁選取。");
    toast("請回到網頁，點選要對談的內容區塊。 ");
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(elements.pickBlockButton, false);
  }
}

async function handleFileUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file || state.ending || state.memoryProcessing) return;
  setBusy(elements.uploadButton, true, "解析中…");
  try {
    const text = await parseSourceFile(file);
    const source = createActiveSource({ kind: "file", title: file.name, mimeType: file.type, text });
    await saveSource(source);
    applySource(source);
    toast(source.truncated
      ? "檔案已載入，超出 Live 來源上限的部分已截斷。"
      : source.tokenWarning
        ? "檔案已載入，來源較長，可能增加 Live 對談延遲。"
        : "檔案已載入。 ");
  } catch (error) {
    toast(error.message, true);
  } finally {
    setBusy(elements.uploadButton, false);
  }
}

async function startSession() {
  if (state.started || state.ending || state.memoryProcessing) return;
  state.settings = await loadSettings();
  await refreshBrowserToolPermission();
  if (!state.settings.apiKey) {
    toast("請先輸入 Gemini API key。", true);
    await openSettings();
    return;
  }

  const mode = state.settings.conversationMode;
  if (mode === "reading" && !state.source) {
    return toast("請先選取網頁內容或上傳檔案。", true);
  }
  const useMicrophone = !state.settings.textOnly;
  if (useMicrophone && await monitorMicrophonePermission() === "denied") {
    toast("麥克風權限目前已封鎖，請先開啟權限再開始對談。", true);
    return;
  }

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
  elements.toolFeed.open = false;
  setStatus(useMicrophone ? "permission" : "connecting");
  renderAll();

  const initialSource = state.source;
  const webSearch = Boolean(state.settings.tavilyApiKey);
  const systemInstruction = mode === "companion"
    ? buildCompanionSystemInstruction(
      state.settings.companionSystemPrompt,
      promptMemories.memories.map((memory) => memory.content),
      new Date(),
      { webSearch },
    )
    : buildSystemInstruction(state.source, { webSearch });
  const mapsEnabled = Boolean(state.settings.mapsApiKey);
  const readingTools = mode === "reading";
  const workspaceInstruction = `${readingTools ? SOURCE_TOOL_SYSTEM_INSTRUCTION : ""}${state.browserToolsGranted ? `${BROWSER_TOOL_SYSTEM_INSTRUCTION}${FORM_TOOL_SYSTEM_INSTRUCTION}` : ""}${mapsEnabled ? buildFindPlaceRules({ webSearch }) : ""}`;
  const additionalToolDeclarations = [
    ...(readingTools ? SOURCE_TOOL_DECLARATIONS : []),
    ...(state.browserToolsGranted ? [...BROWSER_TOOL_DECLARATIONS, ...FORM_TOOL_DECLARATIONS] : []),
    ...(mapsEnabled ? [buildFindPlaceDeclaration({ webSearch })] : []),
  ];
  const toolHandlers = {
    ...(readingTools ? createSourceToolHandlers(() => state.source) : {}),
    ...(state.browserToolsGranted ? { ...createBrowserToolHandlers(), ...createFormToolHandlers() } : {}),
    ...(mapsEnabled ? createPlaceToolHandlers() : {}),
  };

  try {
    state.audio = new BrowserAudioEngine({
      onAudioChunk: (bytes) => state.session?.sendAudio(bytes),
      onLevel: (level) => { elements.levelBar.style.width = `${Math.round(level * 100)}%`; },
      onOutputStarted: () => { avatarStateMachine.toSpeaking(); avatarController?.finishTurn(); },
      onOutputDrained: () => { lipSync?.reset(); avatarController?.finishSpeech(); if (state.started) avatarStateMachine.toListening(); },
    });
    await state.audio.start({ captureMicrophone: useMicrophone });
    lipSync = new LipSyncAnalyzer(state.audio.getAnalyser());
    if (useMicrophone) renderMicrophonePermission("granted");
    state.session = new LiveSession({
      apiKey: state.settings.apiKey,
      tavilyApiKey: state.settings.tavilyApiKey,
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
      onWebSearch: handleWebSearchEvent,
      onYoutubeAnalysis: handleYoutubeAnalysisEvent,
      onEmotion: (emotion) => {
        avatarController?.setEmotion(emotion);
      },
      onGesture: (gesture) => {
        avatarController?.playGesture(gesture);
      },
      onTool: handleToolEvent,
      onError: (error) => {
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
    toast(`無法開始對談：${friendlyApiError(error)}`, true);
    await endSession(false, false);
  }
}

async function openSettings() {
  state.settings = await loadSettings();
  state.memories = await loadMemories();
  elements.settingsApiKey.value = state.settings.apiKey;
  elements.settingsTavilyKey.value = state.settings.tavilyApiKey;
  elements.settingsMapsKey.value = state.settings.mapsApiKey;
  elements.settingsMapsUseLocation.checked = state.settings.mapsUseLocation;
  elements.settingsVoiceName.value = state.settings.voiceName;
  elements.settingsAuxiliaryModel.value = state.settings.auxiliaryModel;
  elements.settingsTrueManMode.checked = state.settings.avatarMode === "true-man";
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
  elements.settingsApiKey.focus();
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
  state.settings = await saveSettings({ ...state.settings, conversationMode: mode });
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
    await checkRequiredModels(next.apiKey, { auxiliaryModel: next.auxiliaryModel });
    await probeLiveModel(next.apiKey, {
      voiceName: next.voiceName,
    });
    if (next.tavilyApiKey) await checkTavilyKey(next.tavilyApiKey);
    if (next.mapsApiKey) await checkMapsKey(next.mapsApiKey);
    state.settings = await saveSettingsWithAvatar(next);
    showSettingsTestStatus("Live 連線成功，設定已儲存。", false, true);
    if (state.memoryProcessing) return;
    const fitted = await saveMemoriesWithinBudget(state.memories, state.settings.companionMemoryBudgetTokens);
    if (fitted.omittedCount || fitted.lockedOverBudget) {
      toast(memoryBudgetNotice(fitted, "記憶已依新預算整理。"), fitted.lockedOverBudget);
    }
  } catch (error) {
    showSettingsTestStatus(friendlyApiError(error), true);
  } finally {
    setBusy(elements.settingsTestButton, false);
  }
}

async function saveSettingsWithAvatar(next) {
  let prepared = null;
  avatarSwitching = true;
  renderAll();
  try {
    if (next.avatarMode !== state.settings.avatarMode) {
      prepared = await prepareAvatarController(next.avatarMode);
    }
    const saved = await saveSettings(next);
    if (prepared) commitAvatarController(prepared, next.avatarMode);
    state.settings = saved;
    renderMicrophonePermission(microphonePermissionStatus?.state || "unknown");
    return saved;
  } catch (error) {
    prepared?.dispose();
    throw error;
  } finally {
    avatarSwitching = false;
    renderAll();
  }
}

async function submitSettings(event) {
  event.preventDefault();
  const next = readSettingsForm();
  if (!next) return;
  try {
    state.settings = await saveSettingsWithAvatar(next);
  } catch (error) {
    showSettingsTestStatus(error.message || "Avatar 模式切換失敗。", true);
    toast(error.message || "Avatar 模式切換失敗，設定未儲存。", true);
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
    avatarMode: elements.settingsTrueManMode.checked ? "true-man" : "vrm",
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

  cancelPendingConfirmations();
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
      if (evictedCount) toast(`已清除 ${evictedCount} 筆最舊且未釘選的歷史紀錄。`);
      if (warning) toast(warning, true);
    } catch (error) {
      toast(`歷史紀錄儲存失敗：${error.message}`, true);
    }
  }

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
  camera: { create: createCameraSource, label: "開鏡頭", note: "使用者現在改用鏡頭，之後的影格是鏡頭拍到的實景。" },
};

function stopVideoSource() {
  state.videoSource?.stop();
  state.videoSource = null;
  state.videoKind = null;
  elements.cameraPreview.srcObject = null;
  elements.cameraPreview.classList.add("is-hidden");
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
  elements.openCameraSettingsButton.classList.add("is-hidden");
  renderControls();
  try {
    await source.start();
    if (state.videoSource !== source) return source.stop();
    if (kind === "camera") {
      elements.cameraPreview.srcObject = source.stream;
      elements.cameraPreview.classList.remove("is-hidden");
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
      elements.openCameraSettingsButton.classList.remove("is-hidden");
      toast("鏡頭權限未允許。", true);
    } else {
      toast(denied ? "已取消分享畫面。" : `無法${label}：${error.message}`, !denied);
    }
  } finally {
    renderControls();
  }
}

async function openCameraSettings() {
  try {
    await chrome.tabs.create({ url: "chrome://settings/content/camera" });
  } catch {
    toast("請在 Chrome 設定 → 隱私權和安全性 → 網站設定 → 攝影機中允許 PageAsk。", true);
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
    denied: ["麥克風權限已封鎖", "請先到 Chrome 麥克風設定允許 PageAsk，才能開始語音對談。"],
    prompt: ["開始前請允許麥克風", "首次開始對談時，請在 Chrome 權限提示中選擇「允許」。"],
    unknown: ["開始前請確認麥克風", "Chrome 需要麥克風權限才能進行 Live 語音對談。"],
  };
  const [title, detail] = copy[permissionState] || copy.unknown;
  elements.microphonePermissionTitle.textContent = title;
  elements.microphonePermissionText.textContent = detail;
  elements.microphoneNotice.className = `microphone-notice ${permissionState === "denied" ? "is-denied" : permissionState === "granted" ? "is-granted" : ""}`;
}

async function openMicrophoneSettings() {
  try {
    await chrome.tabs.create({ url: "chrome://settings/content/microphone" });
  } catch {
    toast("請在 Chrome 設定 → 隱私權和安全性 → 網站設定 → 麥克風中允許 PageAsk。", true);
  }
}

function handleWebSearchEvent(event) {
  handleToolEvent({ ...event, name: "search_web" });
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

function createPlaceToolHandlers() {
  return {
    [FIND_PLACE_TOOL_NAME]: async ({ call, signal }) => {
      const { mapsApiKey, mapsUseLocation } = state.settings;
      const location = mapsUseLocation ? await getCurrentLocation() : null;
      if (signal.aborted) return { response: { result: "工具已取消。" }, scheduling: "SILENT" };
      const { places, text } = await runPlaceSearch(call.args?.query, { apiKey: mapsApiKey, location, signal });
      return { response: { result: text, places }, scheduling: "WHEN_IDLE" };
    },
  };
}

function createBrowserToolHandlers() {
  return Object.fromEntries(BROWSER_TOOL_DECLARATIONS.map((tool) => [
    tool.name,
    ({ call, signal }) => runBrowserTool(call, signal),
  ]));
}

function createFormToolHandlers() {
  return {
    [FORM_TOOL_NAMES.INSPECT]: async () => {
      const result = await sendFormTool({ name: FORM_TOOL_NAMES.INSPECT });
      return { response: result, scheduling: "WHEN_IDLE" };
    },
    [FORM_TOOL_NAMES.FILL]: ({ call, signal }) => runFillFormFields(call, signal),
  };
}

async function sendFormTool(message) {
  const response = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.EXECUTE_FORM_TOOL, ...message });
  if (!response?.ok) throw new Error(response?.error || "表單工具執行失敗。");
  return response.result;
}

// 先以 dryRun 解析每個 ref 的標籤與選項，讓確認卡片列出「欄位：新值」；確認後再對同一分頁、同一網址實際填寫。
async function runFillFormFields(call, signal) {
  const cancelled = { response: { result: "工具已取消。" }, scheduling: "SILENT" };
  const normalized = normalizeFillArgs(call.args);
  if (normalized.error) return { response: { error: normalized.error }, scheduling: "WHEN_IDLE" };
  const preview = await sendFormTool({ name: FORM_TOOL_NAMES.FILL, fields: normalized.fields, dryRun: true });
  if (signal.aborted) return cancelled;
  const fillable = (preview.results || []).filter((item) => item.ok);
  if (!fillable.length) return { response: { ...preview, dry_run: undefined, result: "沒有可以填寫的欄位，沒有變更網頁。" }, scheduling: "WHEN_IDLE" };
  const tab = { title: preview.title, url: preview.url };
  const allowed = await waitForConfirmation(call, signal, null, describeFillPreview(preview, tab));
  if (!allowed) return { response: { result: "使用者拒絕或取消了填表，沒有變更網頁。" }, scheduling: "WHEN_IDLE" };
  if (signal.aborted) return cancelled;
  const result = await sendFormTool({
    name: FORM_TOOL_NAMES.FILL,
    fields: fillable.map(({ ref }) => normalized.fields.find((field) => field.ref === ref)),
    tabId: preview.tab_id,
    expectedUrl: preview.url,
  });
  const skipped = (preview.results || []).filter((item) => !item.ok);
  return {
    response: { ...result, results: [...(result.results || []), ...skipped], note: "表單尚未送出，請使用者自行檢查後送出。" },
    scheduling: "WHEN_IDLE",
  };
}

async function runBrowserTool(call, signal) {
  if (isMutatingBrowserTool(call.name)) {
    const tab = await describeTab(call.args?.tab_id);
    if (signal.aborted) return { response: { result: "工具已取消。" }, scheduling: "SILENT" };
    const allowed = await waitForConfirmation(call, signal, tab);
    if (!allowed) return { response: { result: "使用者拒絕或取消了這項操作。" }, scheduling: "SILENT" };
  }
  if (signal.aborted) return { response: { result: "工具已取消。" }, scheduling: "SILENT" };
  const response = await chrome.runtime.sendMessage({
    type: MESSAGE_TYPES.EXECUTE_BROWSER_TOOL,
    name: call.name,
    args: call.args || {},
  });
  if (!response?.ok) throw new Error(response?.error || "瀏覽器工具執行失敗。");
  return { response: response.result || { result: "操作完成。" }, scheduling: "WHEN_IDLE" };
}

async function describeTab(tabId) {
  if (tabId == null) return null;
  try {
    const tab = await chrome.tabs.get(Number(tabId));
    return { title: tab.title || "", url: tab.url || "" };
  } catch {
    return null;
  }
}

function waitForConfirmation(call, signal, tab = null, detail = "") {
  return new Promise((resolve) => {
    const request = { call, tab, detail, resolve };
    pendingConfirmations.set(call.id, request);
    renderConfirmations();
    const abort = () => {
      if (!pendingConfirmations.has(call.id)) return;
      pendingConfirmations.delete(call.id);
      resolve(false);
      renderConfirmations();
    };
    signal?.addEventListener("abort", abort, { once: true });
    request.cleanup = () => signal?.removeEventListener("abort", abort);
  });
}

function handleConfirmationClick(event) {
  const button = event.target.closest("button[data-confirm-action]");
  if (!button) return;
  const request = pendingConfirmations.get(button.dataset.confirmId);
  if (!request) return;
  pendingConfirmations.delete(button.dataset.confirmId);
  request.cleanup?.();
  request.resolve(button.dataset.confirmAction === "allow");
  renderConfirmations();
}

function cancelPendingConfirmations() {
  for (const request of pendingConfirmations.values()) {
    request.cleanup?.();
    request.resolve(false);
  }
  pendingConfirmations.clear();
  renderConfirmations();
}

function renderConfirmations() {
  const requests = [...pendingConfirmations.values()];
  if (requests.length && elements.toolConfirmation.classList.contains("is-hidden")) {
    // A modal dialog makes the confirmation card unreachable; close them, but never discard unsaved settings.
    let settingsOpen = false;
    for (const dialog of document.querySelectorAll("dialog[open]")) {
      if (dialog === elements.settingsDialog) settingsOpen = true;
      else dialog.close();
    }
    if (settingsOpen) toast("有瀏覽器操作等待確認，關閉設定後即可處理。");
  }
  elements.toolConfirmation.classList.toggle("is-hidden", requests.length === 0);
  elements.confirmationCount.textContent = `${requests.length} 項`;
  elements.confirmationItems.replaceChildren();
  for (const { call, tab, detail: customDetail } of requests) {
    const item = document.createElement("article");
    item.className = "confirmation-item";
    const title = document.createElement("strong");
    title.textContent = confirmationTitle(call.name);
    const detail = document.createElement("p");
    detail.textContent = customDetail || confirmationDetail(call, tab);
    const actions = document.createElement("div");
    actions.className = "confirmation-actions";
    actions.append(
      confirmationButton("allow", "確認執行", call.id, "button button-primary button-small"),
      confirmationButton("deny", "取消", call.id, "button button-secondary button-small"),
    );
    item.append(title, detail, actions);
    elements.confirmationItems.appendChild(item);
  }
}

function confirmationButton(action, label, id, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.confirmAction = action;
  button.dataset.confirmId = id;
  button.textContent = label;
  return button;
}

function confirmationTitle(name) {
  return ({
    activate_tab: "切換瀏覽器分頁",
    add_bookmark: "新增書籤",
    add_to_reading_list: "加入 Reading List",
    download_file: "開始下載檔案",
    navigate_tab: "導覽分頁到新網址",
    close_tab: "關閉瀏覽器分頁",
    fill_form_fields: "填寫網頁表單",
  })[name] || "確認瀏覽器操作";
}

function confirmationDetail(call, tab = null) {
  const args = call.args || {};
  const values = Object.entries(args)
    .filter(([key]) => ["url", "title", "filename", "tab_id", "parent_id"].includes(key) && !(tab && key === "tab_id"))
    .map(([key, value]) => `${key}：${String(value)}`);
  if (tab) {
    values.unshift(`分頁：${tab.title || "未命名分頁"}（tab_id ${args.tab_id}）`);
    if (tab.url) values.splice(1, 0, `目前網址：${tab.url}`);
  }
  return values.join("\n") || "PageAsk 想執行一項瀏覽器操作。";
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
  renderAvatarSurface();
  renderSource();
  renderControls();
  renderTranscript();
  renderTools();
  renderSurface();
  renderConfirmations();
  renderStatus();
}

function renderAvatarSurface() {
  const mode = avatarControllerMode || state.settings.avatarMode;
  const trueMan = mode === "true-man";
  elements.voiceStage.dataset.avatarMode = mode;
  elements.avatarCanvas.classList.toggle("is-hidden", trueMan);
  elements.trueManAvatarCanvas.classList.toggle("is-hidden", !trueMan);
  elements.avatarCanvas.setAttribute("aria-hidden", String(trueMan));
  elements.trueManAvatarCanvas.setAttribute("aria-hidden", String(!trueMan));
  elements.settingsTrueManMode.disabled = state.started || state.ending || state.memoryProcessing || avatarSwitching;
}

function renderSurface() {
  elements.enableBrowserToolsButton.textContent = state.browserToolsGranted ? "瀏覽器工具已啟用" : "啟用瀏覽器工具";
  elements.enableBrowserToolsButton.disabled = state.browserToolsGranted || state.started || state.memoryProcessing;
}

function renderSource() {
  const source = state.source;
  elements.sourceDetailsButton.disabled = !source;
  elements.sourceSummaryTitle.textContent = source ? source.title : "加入一份閱讀來源";
  elements.sourceDetailsButton.title = source ? `${source.title} — 查看來源` : "選取網頁區塊或上傳檔案";
  elements.sourceCard.classList.toggle("is-empty", !source);
  if (!source) {
    elements.sourceState.textContent = "尚未加入";
    elements.sourceKind.textContent = "等待資料";
    elements.sourceTitle.textContent = "選一段真正想讀懂的內容";
    elements.sourcePreview.textContent = "從目前網頁挑選區塊、反白文字按右鍵，或上傳 PDF 與文字檔。";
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
  const metadataLine = describeSourceMetadata(source.metadata);
  elements.sourceKind.textContent = `${kindLabels[source.kind] || "參考來源"}${metadataLine ? ` · ${metadataLine}` : ""}`;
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
  elements.pageButton.disabled = state.ending || state.memoryProcessing;
  elements.pickBlockButton.disabled = state.ending || state.memoryProcessing;
  elements.uploadButton.disabled = state.ending || state.memoryProcessing;
  elements.clearSourceButton.disabled = !state.source || state.ending || state.memoryProcessing || Boolean(sourceBusyLabel);
  renderSourceMenu();
  elements.startButton.disabled = controlsLocked || (requiresSource && !state.source);
  elements.settingsTextOnly.disabled = controlsLocked;
  elements.settingsTrueManMode.disabled = controlsLocked || avatarSwitching;
  elements.muteButton.disabled = !state.started || state.ending || !state.microphoneActive;
  elements.muteButton.classList.toggle("is-hidden", textOnly);
  elements.callActions.classList.toggle("is-text-only", textOnly);
  // 未連線時只顯示開始鍵；連線後隱藏開始鍵，只留通話 icon 與結束鍵。
  elements.callActions.classList.toggle("is-idle", !(state.started || state.ending));
  elements.endButton.disabled = !state.started || state.ending;
  setIconButton(elements.muteButton, state.muted ? "開啟麥克風" : "麥克風靜音", state.muted ? "mic-off" : "mic");
  const videoBlocked = !state.started || state.ending || state.status === "connecting" || state.status === "permission";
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
  if (!elements.transcriptDialog.open) return;
  if (!lines.length) {
    if (elements.transcriptEmpty.parentElement !== elements.transcript) {
      while (elements.transcript.firstChild) elements.transcript.firstChild.remove();
      elements.transcript.append(elements.transcriptEmpty);
    }
    const copy = elements.transcriptEmpty.querySelector("p");
    const companion = (state.activeMode || state.settings.conversationMode) === "companion";
    copy.textContent = companion && state.settings.companionMemoryEnabled
      ? "逐字稿會用於會後整理長期記憶，並保存一份到歷史紀錄；直接關閉面板則不會保存。"
      : "開始後，你和 小書僮 的即時字幕會留在這裡；按下「結束」後會保存到歷史紀錄，直接關閉面板則不會保存。";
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
          : isSourceTool(event.name) || isFormTool(event.name)
            ? renderSourceToolItem(event)
            : renderBrowserToolItem(event);
    elements.toolItems.appendChild(item);
  }
}

function renderSourceToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  const form = isFormTool(event.name);
  const label = form ? (event.name === FORM_TOOL_NAMES.FILL ? "填寫表單" : "查看表單欄位") : sourceToolLabel(event.name);
  title.textContent = `${label} · ${event.status === "loading" ? "執行中" : event.status === "complete" ? "完成" : "失敗"}`;
  const detail = document.createElement("span");
  detail.textContent = form ? summarizeFormToolEvent(event) : summarizeSourceToolEvent(event);
  item.append(title, detail);
  return item;
}

function renderBrowserToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = `${browserToolLabel(event.name)} · ${event.status === "loading" ? "執行中" : event.status === "complete" ? "完成" : "失敗"}`;
  const detail = document.createElement("span");
  detail.textContent = event.error || summarizeToolResult(event.result) || "等待工具結果";
  item.append(title, detail);
  return item;
}

function browserToolLabel(name) {
  return ({
    list_open_tabs: "分頁清單",
    activate_tab: "切換分頁",
    search_history: "搜尋歷史紀錄",
    search_bookmarks: "搜尋書籤",
    list_reading_list: "Reading List",
    add_bookmark: "新增書籤",
    add_to_reading_list: "加入 Reading List",
    list_downloads: "下載狀態",
    download_file: "下載檔案",
    navigate_tab: "導覽分頁",
    close_tab: "關閉分頁",
  })[name] || "瀏覽器工具";
}

function summarizeToolResult(result) {
  if (!result) return "";
  if (typeof result === "string") return excerpt(result, 180);
  if (typeof result !== "object") return String(result);
  if (result.result && typeof result.result === "string") return excerpt(result.result, 180);
  for (const key of ["items", "tabs"]) if (Array.isArray(result[key])) return `回傳 ${result[key].length} 項資料`;
  return Object.entries(result).slice(0, 3).map(([key, value]) => `${key}：${String(value)}`).join("；");
}

function renderWebSearchToolItem(event) {
  const item = document.createElement("div");
  item.className = "tool-item";
  const title = document.createElement("strong");
  title.textContent = event.status === "loading" ? "正在搜尋網路…" : event.status === "complete" ? "查詢完成" : "查詢失敗";
  const query = document.createElement("span");
  query.textContent = event.query || event.error || "未提供查詢內容";
  item.append(title, query);
  if (event.result?.sources?.length) {
    const links = document.createElement("div");
    links.className = "tool-sources";
    for (const source of event.result.sources) {
      const anchor = document.createElement("a");
      anchor.href = source.url;
      anchor.target = "_blank";
      anchor.rel = "noreferrer";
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
        name.rel = "noreferrer";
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
    anchor.rel = "noreferrer";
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
    ready: "準備中", permission: "等待授權", connecting: "連線中", reconnecting: "重連中",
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
