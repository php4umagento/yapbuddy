import { describe, expect, it } from "vitest";
import { characterSwitchLine } from "./characterSwitch.js";
import type { Persona } from "@yapbuddy/protocol";

const base: Persona = {
  buddyId: "b",
  displayName: "Fox",
  animal: "fox",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en-US",
  voiceProviderVoiceId: "v",
  proactivePerDay: 1,
  homeCity: "",
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  uiTheme: "classic",
  uiBg: "black",
};

describe("characterSwitchLine", () => {
  it("mentions the new animal and name in English funny tone", () => {
    const line = characterSwitchLine(base);
    expect(line).toMatch(/Fox/);
    expect(line).toMatch(/fox/i);
    expect(line.length).toBeGreaterThan(10);
  });

  it("uses Polish for pl personas", () => {
    const line = characterSwitchLine({
      ...base,
      displayName: "Lisek",
      speakingLanguage: "pl",
      tone: "rude",
    });
    expect(line).toMatch(/Lisek|lis/i);
    expect(line).toMatch(/No\.|wyszedł|nie rycz/);
  });

  it("changes flavor with tone", () => {
    const funny = characterSwitchLine({ ...base, tone: "funny" });
    const kind = characterSwitchLine({ ...base, tone: "kind" });
    expect(funny).not.toEqual(kind);
  });

  it("uses caveman speech for caveman animal", () => {
    const line = characterSwitchLine({
      ...base,
      displayName: "Ug",
      animal: "caveman",
      tone: "rude",
    });
    expect(line).toMatch(/Me Ug now/);
    expect(line).toMatch(/Fire good/);
  });

  it("uses normal line for panda animal", () => {
    const line = characterSwitchLine({
      ...base,
      displayName: "Panda",
      animal: "panda",
      gender: "male",
      tone: "funny",
    });
    expect(line).toMatch(/Panda/);
  });
});
