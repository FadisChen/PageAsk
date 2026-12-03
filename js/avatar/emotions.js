export const AVATAR_EMOTIONS = Object.freeze([
  "neutral", "happy", "curious", "thoughtful", "surprised", "concerned",
  "sad", "embarrassed", "excited", "amused", "confused", "reassuring",
]);
export const AVATAR_EMOTION_HOLD_SECONDS = 3;

export const AVATAR_EMOTION_TOOL = Object.freeze({
  name: "set_avatar_emotion",
  behavior: "NON_BLOCKING",
  description: "感到開心、好奇、驚訝、害羞、擔心、難過、困惑或想安慰對方時，切換成對應表情，不要一直維持 neutral；每個回覆最多呼叫一次。",
  parameters: {
    type: "OBJECT",
    properties: {
      emotion: { type: "STRING", enum: [...AVATAR_EMOTIONS], description: "回覆的主要表情。" },
    },
    required: ["emotion"],
  },
});

export function normalizeAvatarEmotion(args) {
  const emotion = args && typeof args === "object" && !Array.isArray(args) ? args.emotion : undefined;
  if (!AVATAR_EMOTIONS.includes(emotion)) {
    return { ok: false, error: `不支援的 emotion：${String(emotion ?? "")}。` };
  }
  return { ok: true, emotion };
}
