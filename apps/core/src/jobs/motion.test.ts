import { describe, expect, it } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import { CHARACTER_CATALOG } from "../services/characters.js";
import { shakeLine, shakeSpeakPersona } from "./motion.js";

describe("shakeSpeakPersona", () => {
  const base = {
    buddyId: "b",
    displayName: "Buddy",
    animal: "cat",
    gender: "female",
    tone: "funny",
    speakingLanguage: "en-US",
    voiceProviderVoiceId: CHARACTER_CATALOG.cat_en_us_female!.voiceProviderVoiceId,
    proactivePerDay: 3,
    homeCity: "",
    webSearchEnabled: true,
    brainMode: "buddy",
    quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  } as Persona;

  it("swaps female shake TTS to male catalog voice", () => {
    const out = shakeSpeakPersona(base);
    expect(out.voiceProviderVoiceId).toBe(
      CHARACTER_CATALOG.cat_en_us_male!.voiceProviderVoiceId,
    );
    expect(out.gender).toBe("female");
  });

  it("leaves male persona unchanged", () => {
    const male = { ...base, gender: "male" as const, voiceProviderVoiceId: "keep" };
    expect(shakeSpeakPersona(male).voiceProviderVoiceId).toBe("keep");
  });
});

describe("shakeLine", () => {
  it("returns English by default", () => {
    const { text, index } = shakeLine("en", undefined);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(text.length).toBeGreaterThan(10);
    expect(text).not.toMatch(/trzęs|Hej!/);
  });

  it("avoids repeating the same index when possible", () => {
    const first = shakeLine("en", undefined);
    for (let i = 0; i < 20; i++) {
      const next = shakeLine("en", first.index);
      if (next.index !== first.index) {
        expect(next.text).not.toBe(first.text);
        return;
      }
    }
    // With a pool > 1, we force a different index — should never stay stuck.
    const forced = shakeLine("en", first.index);
    expect(forced.index).not.toBe(first.index);
  });

  it("returns Polish lines for pl", () => {
    const { text } = shakeLine("pl", 0);
    expect(text.length).toBeGreaterThan(10);
  });
});
