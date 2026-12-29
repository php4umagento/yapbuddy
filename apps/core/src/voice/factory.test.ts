import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import type { Persona } from "@yapbuddy/protocol";
import { createVoicePipeline } from "./factory.js";

const persona: Persona = {
  buddyId: "b",
  displayName: "Buddy",
  animal: "fox",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "v",
  proactivePerDay: 1,
  webSearchEnabled: true,
  brainMode: "buddy",
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  uiTheme: "classic",
  uiBg: "black",
};

describe("createVoicePipeline mock", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not call OpenAI or Serper when provider keys are present", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);

    const pipeline = createVoicePipeline(
      loadEnv({
        VOICE_MOCK: "1",
        OPENAI_API_KEY: "sk-test",
        SERPER_API_KEY: "serper-test",
        DEEPGRAM_API_KEY: "dg-test",
        ELEVENLABS_API_KEY: "el-test",
      }),
    );
    await pipeline.run({
      audio: Buffer.from("silence"),
      persona,
      history: [],
    });

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
