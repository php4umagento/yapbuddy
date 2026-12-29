import { describe, expect, it } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import { softSafeTone, toneSystemPrompt } from "./persona.js";

const base: Persona = {
  buddyId: "b1",
  displayName: "Buddy",
  animal: "fox",
  gender: "male",
  tone: "rude",
  softMode: false,
  speakingLanguage: "en-GB",
  voiceProviderVoiceId: "v",
  proactivePerDay: 0,
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  homeCity: "",
  onboardingStatus: "done",
  uiTheme: "classic",
  uiBg: "black",
};

describe("soft household mode", () => {
  it("clamps harsh tones when softMode is on", () => {
    expect(softSafeTone("rude", true)).toBe("kind");
    expect(softSafeTone("sarcastic", true)).toBe("kind");
    expect(softSafeTone("grumpy", true)).toBe("kind");
    expect(softSafeTone("funny", true)).toBe("funny");
    expect(softSafeTone("kind", true)).toBe("kind");
    expect(softSafeTone("rude", false)).toBe("rude");
  });

  it("injects soft policy into the voice prompt", () => {
    const hard = toneSystemPrompt({ ...base, softMode: false, tone: "rude" });
    expect(hard).not.toMatch(/SOFT HOUSEHOLD MODE/);
    expect(hard).toMatch(/TON = RUDE|TONE = RUDE|rude/i);

    const soft = toneSystemPrompt({ ...base, softMode: true, tone: "rude" });
    expect(soft).toMatch(/SOFT HOUSEHOLD MODE/);
    expect(soft).toMatch(/TON = KIND|TONE = KIND|kind/i);
    expect(soft).not.toMatch(/TON = RUDE|TONE = RUDE/);
  });
});
