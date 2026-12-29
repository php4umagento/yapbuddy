import { describe, expect, it } from "vitest";
import { EMPTY_AGENT_CREDS } from "../agents/types.js";
import type { AccountBrain } from "./persona.js";
import {
  capabilitiesPitchBlock,
  isCapabilitiesAsk,
} from "./capabilitiesPitch.js";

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

describe("isCapabilitiesAsk", () => {
  it("flags capability questions", () => {
    expect(isCapabilitiesAsk("What can you do?")).toBe(true);
    expect(isCapabilitiesAsk("How can you help me?")).toBe(true);
    expect(isCapabilitiesAsk("Co umiesz?")).toBe(true);
    expect(isCapabilitiesAsk("W czym możesz mi pomóc?")).toBe(true);
    expect(isCapabilitiesAsk("Qué puedes hacer?")).toBe(true);
  });

  it("skips unrelated chitchat", () => {
    expect(isCapabilitiesAsk("Tell me a joke")).toBe(false);
    expect(isCapabilitiesAsk("How are you?")).toBe(false);
    expect(isCapabilitiesAsk("I drank 500ml of water")).toBe(false);
  });
});

describe("capabilitiesPitchBlock", () => {
  it("promotes ledger, search, weather, time, switch, Stick and agents", () => {
    const text = capabilitiesPitchBlock({
      brain: brain({ backend: "buddy", agentPairToken: "pair_x" }),
      pluginOnline: { hermes: false, openclaw: false },
      webSearchEnabled: true,
    });
    expect(text).toMatch(/CAPABILITY PITCH/);
    expect(text).toMatch(/ledger/i);
    expect(text).toMatch(/web search/i);
    expect(text).toMatch(/weather/i);
    expect(text).toMatch(/time and date/i);
    expect(text).toMatch(/character switch/i);
    expect(text).toMatch(/battery/i);
    expect(text).toMatch(/proactive/i);
    expect(text).toMatch(/Hermes/);
    expect(text).toMatch(/OpenClaw/);
    expect(text).toMatch(/Pipedream/);
    expect(text).toMatch(/webhook/i);
    expect(text).toMatch(/invite/i);
    expect(text).toMatch(/Never say you are a generic chatbot/);
  });

  it("notes when Hermes is active and online", () => {
    const text = capabilitiesPitchBlock({
      brain: brain({
        backend: "hermes",
        agentPairToken: "pair_x",
      }),
      pluginOnline: { hermes: true, openclaw: false },
    });
    expect(text).toContain("Active brain right now: hermes");
    expect(text).toMatch(/Hermes is ACTIVE and online/);
  });

  it("notes web search off", () => {
    const text = capabilitiesPitchBlock({
      brain: brain(),
      pluginOnline: { hermes: false, openclaw: false },
      webSearchEnabled: false,
    });
    expect(text).toMatch(/web search exists but is off/i);
  });
});
