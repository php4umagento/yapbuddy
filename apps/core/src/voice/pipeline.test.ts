import { describe, expect, it } from "vitest";
import { mockLlm, mockStt, mockTts } from "./adapters/mock.js";
import { VoicePipeline } from "./pipeline.js";
import type { Persona } from "@yapbuddy/protocol";
import type { LlmAdapter } from "./types.js";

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

describe("VoicePipeline", () => {
  it("runs mock STT→LLM→TTS", async () => {
    const pipeline = new VoicePipeline(mockStt, mockLlm, mockTts);
    const result = await pipeline.run({
      audio: Buffer.from("x"),
      persona,
      history: [],
    });
    expect(result.transcript).toBe("Hello buddy");
    expect(result.replyText).toContain("Hello buddy");
    expect(result.audio.length).toBeGreaterThan(0);
    expect(result.ttfaMs).toBeGreaterThanOrEqual(0);
  });

  it("searches directly, then calls the LLM once with the result in the tool role", async () => {
    const calls: Array<Parameters<LlmAdapter["complete"]>[0]> = [];
    const llm: LlmAdapter = {
      id: "spy",
      async complete(o) {
        calls.push(o);
        return { kind: "text", text: "Two nil." };
      },
    };
    const spoken: string[] = [];
    const pipeline = new VoicePipeline(mockStt, llm, mockTts, undefined, {
      definitions: [],
      execute: async () => ({ forModel: "RESULT" }),
    });
    const result = await pipeline.runText({
      text: "Who won the match yesterday?",
      persona,
      history: [],
      onProgress: async (e) => void spoken.push(e.type),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.tools).toBeUndefined();
    expect(calls[0]!.messages.at(-1)).toMatchObject({ role: "tool", content: "RESULT" });
    expect(spoken).toEqual(["searching"]);
    expect(result.replyText).toBe("Two nil.");
  });

  it("streams PCM chunks before the full WAV is ready", async () => {
    const chunks: number[] = [];
    let before = false;
    const pipeline = new VoicePipeline(mockStt, mockLlm, mockTts);
    const result = await pipeline.runText({
      text: "hi",
      persona,
      history: [],
      onBeforeAudio: async () => {
        before = true;
      },
      onPcmChunk: async (pcm) => {
        expect(before).toBe(true);
        chunks.push(pcm.length);
      },
    });
    expect(result.streamedPcm).toBe(true);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(result.metrics.ttsFirstByteMs).toBeTypeOf("number");
    expect(result.audio.toString("ascii", 0, 4)).toBe("RIFF");
  });

  it("starts web_search without waiting for moderation to finish", async () => {
    const realFetch = globalThis.fetch;
    let searchAt = 0;
    const t0 = Date.now();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/moderations")) {
        await new Promise((r) => setTimeout(r, 100));
        return new Response(JSON.stringify({ results: [{ flagged: false, categories: {} }] }), {
          status: 200,
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;

    try {
      const llm: LlmAdapter = {
        id: "spy",
        async complete() {
          return { kind: "text", text: "Done." };
        },
      };
      const pipeline = new VoicePipeline(mockStt, llm, mockTts, "sk-test-key", {
        definitions: [],
        execute: async () => {
          searchAt = Date.now();
          return { forModel: "RESULT" };
        },
      });
      await pipeline.runText({
        text: "Who won the match yesterday?",
        persona,
        history: [],
      });
      // Serper must begin before the ~100ms moderation round-trip ends.
      expect(searchAt).toBeGreaterThan(0);
      expect(searchAt - t0).toBeLessThan(80);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("on a Stick weather turn lets the LLM ask for the place, then fetches its weather", async () => {
    const queries: unknown[] = [];
    const llm: LlmAdapter = {
      id: "spy",
      async complete(o) {
        const said = String(o.messages.at(-1)?.content);
        if (!o.tools) return { kind: "text", text: "Sunny." };
        if (!said.includes("London")) return { kind: "text", text: "Which city?" };
        return {
          kind: "tool_calls",
          rawAssistant: { role: "assistant", content: null },
          calls: [{ id: "1", name: "get_weather", args: { place: "London" } }],
        };
      },
    };
    // no web search runner: weather must work without it
    const pipeline = new VoicePipeline(mockStt, llm, mockTts, undefined, undefined, async (args) => {
      queries.push(args.place);
      return "RESULT";
    });
    const ask = await pipeline.runText({ text: "What's the weather?", persona, history: [], askPlace: true });
    expect(ask.replyText).toBe("Which city?");
    expect(queries).toEqual([]);
    const answer = await pipeline.runText({
      text: "London",
      persona,
      history: [
        { role: "user", content: "What's the weather?" },
        { role: "assistant", content: "Which city?" },
      ],
      askPlace: true,
      onProgress: async (e) => void queries.push(e.type),
    });
    expect(answer.replyText).toBe("Sunny.");
    expect(queries).toEqual(["London", "searching"]);
  });
});
