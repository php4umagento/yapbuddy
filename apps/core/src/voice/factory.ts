import type { Env } from "@yapbuddy/config";
import {
  createWebSearchPlugin,
  formatSearchResultsForLlm,
  type WebSearchHit,
} from "../plugins/webSearch.js";
import { createDeepgramStt } from "./adapters/deepgram.js";
import { createElevenLabsTts } from "./adapters/elevenlabs.js";
import { mockLlm, mockStt, mockTts } from "./adapters/mock.js";
import { createOpenAiLlm, createOpenAiStt, createOpenAiTts } from "./adapters/openai.js";
import { VoicePipeline } from "./pipeline.js";
import type { VoiceToolRunner } from "./types.js";

function createSerperToolRunner(apiKey: string): VoiceToolRunner {
  const plugin = createWebSearchPlugin(apiKey);
  const tool = plugin.tools[0]!;
  return {
    definitions: [
      {
        name: tool.name,
        description: tool.description,
        parameters: (tool.parameters as Record<string, unknown>) ?? {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
      },
    ],
    async execute(name, args) {
      const result = (await plugin.execute(name, args, {
        accountId: "voice",
        buddyId: "voice",
        requestApproval: async () => true,
        getSecret: async () => null,
      })) as { query?: string; results?: WebSearchHit[]; error?: string };
      if (result.error && !result.results?.length) {
        return result;
      }
      const hits = result.results ?? [];
      console.log(
        JSON.stringify({
          msg: "web_search_hits",
          query: result.query ?? null,
          titles: hits.slice(0, 5).map((h) => h.title),
        }),
      );
      return {
        ...result,
        forModel: formatSearchResultsForLlm(result.query ?? "", hits),
      };
    },
  };
}

export function createVoicePipeline(env: Env, opts?: { forceMock?: boolean }): VoicePipeline {
  if (opts?.forceMock || env.VOICE_MOCK === "1") {
    // Mock turns stay local: no OpenAI moderation key and no Serper tool runner.
    return new VoicePipeline(mockStt, mockLlm, mockTts);
  }

  const tools = env.SERPER_API_KEY ? createSerperToolRunner(env.SERPER_API_KEY) : undefined;

  if (env.DEPLOY_MODE === "selfhosted" && env.LOCAL_AI_URL) {
    const url = env.LOCAL_AI_URL.replace(/\/$/, "");
    const key = env.LOCAL_AI_KEY || "local";
    return new VoicePipeline(
      createOpenAiStt(key, { url: env.LOCAL_STT_URL?.replace(/\/$/, "") || url, model: env.LOCAL_STT_MODEL || "whisper-1" }),
      createOpenAiLlm(key, { url, model: env.LOCAL_CHAT_MODEL || "llama3.2" }),
      createOpenAiTts(key, { url: env.LOCAL_TTS_URL?.replace(/\/$/, "") || url, model: env.LOCAL_TTS_MODEL || "tts-1", voice: env.LOCAL_TTS_VOICE || "alloy" }),
      undefined, tools,
    );
  }
  const stt = env.DEEPGRAM_API_KEY
    ? createDeepgramStt(env.DEEPGRAM_API_KEY)
    : env.OPENAI_API_KEY
      ? createOpenAiStt(env.OPENAI_API_KEY)
      : mockStt;

  const llm = env.OPENAI_API_KEY ? createOpenAiLlm(env.OPENAI_API_KEY) : mockLlm;

  const tts = env.ELEVENLABS_API_KEY
    ? createElevenLabsTts(env.ELEVENLABS_API_KEY)
    : env.OPENAI_API_KEY
      ? createOpenAiTts(env.OPENAI_API_KEY)
      : mockTts;

  return new VoicePipeline(stt, llm, tts, env.OPENAI_API_KEY, tools);
}
