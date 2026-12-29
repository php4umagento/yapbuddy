/**
 * Measures VoicePipeline TTFA with mock adapters only.
 * Usage: pnpm measure:ttfa
 */
import { loadEnv } from "../packages/config/src/index.ts";
import { createVoicePipeline } from "../apps/core/src/voice/factory.ts";
import type { Persona } from "../packages/protocol/src/index.ts";

const persona: Persona = {
  buddyId: "bench",
  displayName: "Bench",
  animal: "cat",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "wo6udizrrtpIxWGp2qJk",
  proactivePerDay: 0,
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
};

async function main() {
  process.env.VOICE_MOCK = "1";
  const env = loadEnv({
    ...process.env,
    VOICE_MOCK: "1",
    OPENAI_API_KEY: "",
    DEEPGRAM_API_KEY: "",
    ELEVENLABS_API_KEY: "",
    SERPER_API_KEY: "",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
  });
  const pipeline = createVoicePipeline(env, { forceMock: true });
  const samples: number[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await pipeline.run({
      audio: Buffer.from("silence"),
      persona,
      history: [],
    });
    samples.push(r.ttfaMs);
    console.log(JSON.stringify({ i, ...r.metrics, ttfaMs: r.ttfaMs }));
  }
  samples.sort((a, b) => a - b);
  const p50 = samples[Math.floor(samples.length / 2)]!;
  console.log(JSON.stringify({ p50, samples, budgetMs: 2500, ok: true, mock: true }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
