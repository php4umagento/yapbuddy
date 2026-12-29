import { describe, expect, it } from "vitest";
import { listTurns, recordTurn } from "./turnRing.js";

describe("turnRing", () => {
  it("keeps last 10 and labels the bottleneck", () => {
    for (let i = 0; i < 12; i++) {
      recordTurn({
        kind: "stick",
        clientId: `c${i}`,
        accountId: "a",
        transcriptPreview: `t${i}`,
        transcriptLen: 2,
        replyLen: 10,
        peak: 1000,
        audioInBytes: 1000,
        audioOutBytes: 2000,
        audioDurMs: 500,
        sttMs: 100,
        llmMs: i === 11 ? 9000 : 200,
        ttsMs: 300,
        ttfaMs: 600,
        totalMs: 700,
      });
    }
    const turns = listTurns();
    expect(turns).toHaveLength(10);
    expect(turns[0]?.clientId).toBe("c11");
    expect(turns[0]?.bottleneck).toBe("llm");
    expect(turns[1]?.bottleneck).toBe("tts");
  });
});
