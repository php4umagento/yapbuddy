import { describe, expect, it } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import { mockStt, mockTts } from "./adapters/mock.js";
import { VoicePipeline } from "./pipeline.js";
import type { LlmAdapter } from "./types.js";

const persona: Persona = {
  buddyId: "b1",
  displayName: "Buddy",
  animal: "cat",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en-GB",
  voiceProviderVoiceId: "v",
  proactivePerDay: 1,
  webSearchEnabled: true,
  brainMode: "buddy",
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  uiTheme: "classic",
  uiBg: "black",
};

describe("VoicePipeline switch_buddy", () => {
  it("offers switch_buddy and speaks as the new persona after the tool runs", async () => {
    const calls: Array<Parameters<LlmAdapter["complete"]>[0]> = [];
    let step = 0;
    const llm: LlmAdapter = {
      id: "spy",
      async complete(o) {
        calls.push(o);
        if (step++ === 0) {
          return {
            kind: "tool_calls",
            calls: [{ id: "1", name: "switch_buddy", args: { animal: "fox" } }],
            rawAssistant: { role: "assistant", content: null, tool_calls: [] },
          };
        }
        return { kind: "text", text: "Fox here now." };
      },
    };
    const switched: Persona = {
      ...persona,
      buddyId: "b2",
      animal: "fox",
      displayName: "Fox",
      voiceProviderVoiceId: "fox-voice",
    };
    let switchArgs: Record<string, unknown> | undefined;
    const pipeline = new VoicePipeline(mockStt, llm, mockTts);
    const result = await pipeline.runText({
      // No animal/gender/tone named → not a magic phrase, so the LLM gets the switch_buddy tool.
      text: "switch to someone else",
      persona,
      history: [],
      switchBuddy: async (args) => {
        switchArgs = args;
        return {
          persona: switched,
          summary: JSON.stringify({ ok: true, animal: "fox" }),
        };
      },
    });
    expect(switchArgs).toEqual({ animal: "fox" });
    expect(calls[0]!.tools?.some((t) => t.name === "switch_buddy")).toBe(true);
    expect(calls[1]!.messages.some((m) => m.role === "tool")).toBe(true);
    expect(result.replyText).toBe("Fox here now.");
  });

  it("magic phrase naming an animal switches without an LLM tool round-trip", async () => {
    const calls: Array<Parameters<LlmAdapter["complete"]>[0]> = [];
    const llm: LlmAdapter = {
      id: "spy",
      async complete(o) {
        calls.push(o);
        return { kind: "text", text: "Fox here now." };
      },
    };
    let switchArgs: Record<string, unknown> | undefined;
    const pipeline = new VoicePipeline(mockStt, llm, mockTts);
    const result = await pipeline.runText({
      text: "switch to the fox",
      persona,
      history: [],
      switchBuddy: async (args) => {
        switchArgs = args;
        return {
          persona: { ...persona, buddyId: "b2", animal: "fox", displayName: "Fox" },
          summary: JSON.stringify({ ok: true, animal: "fox" }),
        };
      },
    });
    expect(switchArgs).toEqual({ animal: "fox" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.tools).toBeUndefined();
    expect(calls[0]!.messages.some((m) => m.role === "tool")).toBe(true);
    expect(calls[0]!.system).toContain("Fox");
    expect(result.replyText).toBe("Fox here now.");
  });
});
