/** Provider fetch ceilings — hung STT/LLM/TTS must surface as turn_failed, not forever-thinking. */
export const VOICE_TIMEOUT_MS = {
  stt: 15_000,
  llm: 30_000,
  tts: 45_000,
} as const;

export function voiceSignal(kind: keyof typeof VOICE_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(VOICE_TIMEOUT_MS[kind]);
}
