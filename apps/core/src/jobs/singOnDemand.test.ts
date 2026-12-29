import { describe, expect, it } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import {
  composeSingNudge,
  isSingAsk,
  rememberBuddySing,
  recentBuddySings,
  singTextAvoided,
} from "./singOnDemand.js";

const persona = (over: Partial<Persona> = {}): Persona => ({
  buddyId: "buddy_test",
  displayName: "Mittens",
  animal: "cat",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en-GB",
  voiceProviderVoiceId: "KTAbPR4QFlhaTpde6md8",
  proactivePerDay: 1,
  homeCity: "",
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  onboardingStatus: "done",
  ...over,
});

describe("isSingAsk", () => {
  it("matches clear sing asks", () => {
    expect(isSingAsk("Sing")).toBe(true);
    expect(isSingAsk("Can you sing?")).toBe(true);
    expect(isSingAsk("Sing me a song")).toBe(true);
    expect(isSingAsk("Sing something")).toBe(true);
    expect(isSingAsk("Zaśpiewaj")).toBe(true);
    expect(isSingAsk("Chante moi une chanson")).toBe(true);
    expect(isSingAsk("Cántame")).toBe(true);
    expect(isSingAsk("एक गाना गाओ")).toBe(true);
  });

  it("rejects commentary", () => {
    expect(isSingAsk("That song was terrible")).toBe(false);
    expect(isSingAsk("What is the weather?")).toBe(false);
  });
});

describe("composeSingNudge", () => {
  it("returns a [sings] pool line", () => {
    const out = composeSingNudge({ persona: persona() });
    expect(out.source).toBe("pool");
    expect(out.text).toMatch(/^\[sings\]/);
  });

  it("avoids recent lines", () => {
    const first = composeSingNudge({ persona: persona() });
    const next = composeSingNudge({
      persona: persona(),
      avoidTexts: [first.text],
    });
    expect(singTextAvoided(next.text, [first.text])).toBe(false);
    expect(next.text).not.toBe(first.text);
  });

  it("tracks per-buddy recent sings", () => {
    const p = persona({ buddyId: "buddy_sing_1" });
    const line = composeSingNudge({ persona: p }).text;
    rememberBuddySing(p.buddyId, line);
    expect(recentBuddySings(p.buddyId)).toContain(line);
  });
});
