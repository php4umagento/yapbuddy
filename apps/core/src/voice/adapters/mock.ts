import type { LlmAdapter, SttAdapter, TtsAdapter } from "../types.js";
import { pcm16MonoToWav } from "../wav.js";

/** Deterministic adapters for tests and offline smoke */
export const mockStt: SttAdapter = {
  id: "mock-stt",
  async transcribe() {
    return "Hello buddy";
  },
};

/** Mock replies should echo the user's words, not the safety wrap sent to a real LLM. */
export function unwrapMockUserText(text: string): string {
  const quoted = text.match(/"""([\s\S]*?)"""/);
  return (quoted?.[1] ?? text).trim();
}

export const mockLlm: LlmAdapter = {
  id: "mock-llm",
  async complete({ messages }) {
    const last = messages[messages.length - 1];
    const text =
      last && "content" in last && typeof last.content === "string" ? last.content : "";
    return { kind: "text", text: `You said: ${unwrapMockUserText(text)}` };
  },
};

function mockTonePcm(samples = 1600): Buffer {
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    // Soft 440 Hz tone so speakers aren't silent in manual mock runs.
    const s = Math.sin((2 * Math.PI * 440 * i) / 16_000) * 8000;
    pcm.writeInt16LE(s | 0, i * 2);
  }
  return pcm;
}

/** ~100 ms of PCM16 @ 16 kHz — WAV for web; stream yields raw PCM for Stick. */
export const mockTts: TtsAdapter = {
  id: "mock-tts",
  async synthesize() {
    return pcm16MonoToWav(mockTonePcm(), 16_000);
  },
  async *synthesizeStream() {
    const pcm = mockTonePcm();
    // Two chunks so Stick stream path exercises multi-frame play.
    const mid = pcm.length / 2;
    yield pcm.subarray(0, mid);
    yield pcm.subarray(mid);
  },
};
