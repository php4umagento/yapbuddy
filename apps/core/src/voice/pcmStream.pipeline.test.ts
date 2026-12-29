/**
 * End-to-end pipeline: variable-length mock TTS → onPcmChunk collection.
 * Asserts Stick stream path emits exactly the PCM the TTS adapter produced.
 */
import { describe, expect, it } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import { VoicePipeline } from "./pipeline.js";
import { mockLlm, mockStt } from "./adapters/mock.js";
import type { TtsAdapter } from "./types.js";
import { pcm16MonoToWav } from "./wav.js";
import { pcmBytesForMs } from "./pcmPath.sim.js";

const persona: Persona = {
  buddyId: "b",
  displayName: "Buddy",
  animal: "fox",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "v",
  proactivePerDay: 1,
  webSearchEnabled: false,
  brainMode: "buddy",
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  uiTheme: "classic",
  uiBg: "black",
};

function tonePcm(bytes: number): Buffer {
  const even = bytes - (bytes & 1);
  const pcm = Buffer.alloc(even);
  const samples = even / 2;
  for (let i = 0; i < samples; i++) {
    const s = Math.sin((2 * Math.PI * 440 * i) / 16_000) * 4000;
    pcm.writeInt16LE(s | 0, i * 2);
  }
  return pcm;
}

function ttsForDuration(durationMs: number): { adapter: TtsAdapter; pcm: Buffer } {
  const pcm = tonePcm(pcmBytesForMs(durationMs));
  return {
    pcm,
    adapter: {
      id: "test-tts",
      async synthesize() {
        return pcm16MonoToWav(pcm, 16_000);
      },
      async *synthesizeStream() {
        for (let off = 0; off < pcm.length; off += 4096) {
          yield pcm.subarray(off, off + 4096);
        }
      },
    },
  };
}

describe("pipeline PCM stream — measured short/long", () => {
  for (const durationMs of [500, 3000, 8000]) {
    it(`collects every byte for ${durationMs}ms mock TTS`, async () => {
      const { adapter, pcm: expectedPcm } = ttsForDuration(durationMs);
      const pipeline = new VoicePipeline(mockStt, mockLlm, adapter);
      const chunks: Buffer[] = [];
      const result = await pipeline.runText({
        text: "hi",
        persona,
        history: [],
        onBeforeAudio: async () => {},
        onPcmChunk: async (pcm) => {
          chunks.push(Buffer.from(pcm));
        },
      });
      const got = Buffer.concat(chunks);
      expect(got.length).toBe(expectedPcm.length);
      expect(got.equals(expectedPcm)).toBe(true);
      expect(result.streamedPcm).toBe(true);
    }, 15_000);
  }
});
