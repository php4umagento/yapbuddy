import { describe, expect, it } from "vitest";
import { EMPTY_AGENT_CREDS } from "../agents/types.js";
import { brainAwarenessBlock, type BrainAwarenessSnapshot } from "./brainAwareness.js";
import type { AccountBrain } from "./persona.js";

function brain(partial: Partial<AccountBrain> = {}): AccountBrain {
  return {
    backend: "buddy",
    direction: "two_way",
    webhookUrl: "",
    webhookSecret: null,
    ...EMPTY_AGENT_CREDS,
    ...partial,
  };
}

describe("brainAwarenessBlock", () => {
  it("marks buddy active and hermes offline when not online", () => {
    const snap: BrainAwarenessSnapshot = {
      brain: brain({
        backend: "buddy",
        agentPairToken: "pair_x",
      }),
      pluginOnline: { hermes: false, openclaw: false },
      webSearchEnabled: true,
    };
    const text = brainAwarenessBlock(snap);
    expect(text).toContain("active brain is buddy");
    expect(text).toMatch(/hermes: available; plugin offline/);
    expect(text).toMatch(/buddy: ACTIVE/);
    expect(text).not.toMatch(/hermes:.*plugin online/);
  });

  it("shows hermes active and online", () => {
    const text = brainAwarenessBlock({
      brain: brain({
        backend: "hermes",
        direction: "two_way",
        agentPairToken: "pair_x",
      }),
      pluginOnline: { hermes: true, openclaw: false },
    });
    expect(text).toContain("active brain is hermes (two_way)");
    expect(text).toMatch(/hermes: ACTIVE; plugin online/);
  });

  it("notes pipedream not configured", () => {
    const text = brainAwarenessBlock({
      brain: brain({ backend: "buddy" }),
      pluginOnline: { hermes: false, openclaw: false },
    });
    expect(text).toMatch(/pipedream: not set up; not configured/);
  });

  it("notes web search off", () => {
    const text = brainAwarenessBlock({
      brain: brain(),
      pluginOnline: { hermes: false, openclaw: false },
      webSearchEnabled: false,
    });
    expect(text).toContain("Web search is off");
  });
});
