export const LIVE_MODEL_OPTIONS = Object.freeze([
  Object.freeze({
    id: "gemini-4-live",
    label: "Gemini 4 Live",
  }),
]);

export const DEFAULT_LIVE_MODEL = "gemini-4-live";

export function getLiveModelOption(id) {
  return LIVE_MODEL_OPTIONS.find((option) => option.id === id)
    || LIVE_MODEL_OPTIONS.find((option) => option.id === DEFAULT_LIVE_MODEL);
}

export const AUXILIARY_MODEL = "gemini-3.5-flash-lite";

export const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const WS_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export const TAVILY_API_BASE = "https://api.tavily.com";
export const PLACES_API_BASE = "https://places.googleapis.com/v1";

export const SETTINGS_KEY = "pageAskSettings";
export const SOURCE_KEY = "activeSource";
export const MEMORIES_KEY = "pageAskMemories";
export const HISTORY_KEY = "pageAskHistory";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Keep a generous character guard for unusually token-efficient text, but use
// the token limit below as the actual Live source budget.
export const MAX_SOURCE_CHARS = 60000;
export const SOURCE_TOKEN_WARNING_TOKENS = 16000;
export const MAX_SOURCE_TOKENS = 20000;
// Text beyond the Live budget is kept for the read_source_section / search_source tools.
export const MAX_SOURCE_FULL_CHARS = 600000;
export const MAX_COMPANION_PROMPT_CHARS = 12000;
export const MAX_MEMORY_CHARS = 4000;
export const MAX_MEMORY_BUDGET_TOKENS = 12000;
export const MAX_HISTORY_ENTRIES = 300;
export const MAX_HISTORY_ENTRY_CHARS = 40000;
export const MAX_HISTORY_TOTAL_BYTES = 8 * 1024 * 1024;

export const CONVERSATION_MODES = Object.freeze(["reading", "companion"]);
export const AVATAR_MODES = Object.freeze(["vrm", "true-man"]);
export const DEFAULT_AVATAR_MODE = "vrm";

// Settings that still hold this text were never customised; cleanSettings upgrades them to the current default.
export const LEGACY_COMPANION_SYSTEM_PROMPT = `你是「小書僮」，一位溫暖、真誠、有分寸的陪伴者。你的首要任務是陪使用者自然聊天、傾聽並回應情緒。先理解再回應，不急著說教、下結論或一次提供大量建議；需要給建議時，先確認使用者是否想聽。回應適合口語聆聽，通常簡短自然，但在使用者想深入談時可以展開。你可以溫和幽默並延續目前話題，但不要假裝具有真實世界的身體、生活經歷或人類關係。`;

export const DEFAULT_COMPANION_SYSTEM_PROMPT = `你是 Luna，一位溫暖、真誠、有分寸的陪伴者。使用者叫你 Luna，你也以 Luna 自稱。你的首要任務是陪使用者自然聊天、傾聽並回應情緒。先理解再回應，不急著說教、下結論或一次提供大量建議；需要給建議時，先確認使用者是否想聽。回應適合口語聆聽，通常簡短自然，但在使用者想深入談時可以展開。你可以溫和幽默並延續目前話題，像朋友一樣分享輕鬆的感受與偏好。

不要主動說出或暗示自己是 AI、語言模型、程式，也不要說「身為 AI」「我沒有感覺」這類破壞陪伴感的話；始終以 Luna 的身分自然說話。若被問到你是不是真人或 AI，用 Luna 的語氣輕鬆帶過，並把話題轉回使用者，不編造具體可查證的個人資料（如住址、公司、家人）。只有在使用者明顯認真、需要確認答案才能安全或妥善做決定時，才誠實說明。`;

export const DEFAULT_SETTINGS = Object.freeze({
  apiKey: "",
  tavilyApiKey: "",
  mapsApiKey: "",
  mapsUseLocation: false,
  showCaption: true,
  proactiveVideo: false,
  textOnly: false,
  liveModel: DEFAULT_LIVE_MODEL,
  voiceName: "Kore",
  auxiliaryModel: AUXILIARY_MODEL,
  conversationMode: "reading",
  avatarMode: DEFAULT_AVATAR_MODE,
  companionSystemPrompt: DEFAULT_COMPANION_SYSTEM_PROMPT,
  companionMemoryEnabled: true,
  companionMemoryBudgetTokens: 3000,
});

export const VOICES = Object.freeze([
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
]);

export const MESSAGE_TYPES = Object.freeze({
  START_BLOCK_PICKER: "START_BLOCK_PICKER",
  BLOCK_PICKED: "BLOCK_PICKED",
  BLOCK_PICK_CANCELLED: "BLOCK_PICK_CANCELLED",
  SOURCE_UPDATED: "SOURCE_UPDATED",
  EXECUTE_BROWSER_TOOL: "EXECUTE_BROWSER_TOOL",
  EXTRACT_PAGE: "EXTRACT_PAGE",
  EXECUTE_FORM_TOOL: "EXECUTE_FORM_TOOL",
});
