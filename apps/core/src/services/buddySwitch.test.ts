import { describe, expect, it } from "vitest";
import {
  fixBuddySwitchTranscript,
  inferBuddySwitchPatch,
  needsBuddySwitch,
  parseBuddySwitchArgs,
  resolveBuddySwitch,
} from "./buddySwitch.js";

const base = {
  animal: "cat" as const,
  gender: "male" as const,
  tone: "funny" as const,
  speakingLanguage: "pl" as const,
};

describe("resolveBuddySwitch", () => {
  it("switches animal only and freezes language", () => {
    const plan = resolveBuddySwitch(base, { animal: "fox" });
    expect(plan.changed).toBe(true);
    expect(plan.characterChanged).toBe(true);
    expect(plan.characterId).toBe("fox_pl_male");
    expect(plan.speakingLanguage).toBe("pl");
    expect(plan.tone).toBeUndefined();
  });

  it("switches tone only without character change", () => {
    const plan = resolveBuddySwitch(base, { tone: "rude" });
    expect(plan.changed).toBe(true);
    expect(plan.characterChanged).toBe(false);
    expect(plan.characterId).toBe("cat_pl_male");
    expect(plan.tone).toBe("rude");
  });

  it("switches animal + gender + tone together", () => {
    const plan = resolveBuddySwitch(base, {
      animal: "panda",
      gender: "female",
      tone: "kind",
    });
    expect(plan.characterId).toBe("panda_pl_female");
    expect(plan.characterChanged).toBe(true);
    expect(plan.tone).toBe("kind");
    expect(plan.speakingLanguage).toBe("pl");
  });

  it("is a no-op when patch matches current", () => {
    const plan = resolveBuddySwitch(base, {
      animal: "cat",
      gender: "male",
      tone: "funny",
    });
    expect(plan.changed).toBe(false);
    expect(plan.characterChanged).toBe(false);
    expect(plan.tone).toBeUndefined();
  });

  it("never moves language even if speakingLanguage differs across en-*", () => {
    const us = { ...base, speakingLanguage: "en-US" as const };
    const plan = resolveBuddySwitch(us, { animal: "dog", gender: "female" });
    expect(plan.characterId).toBe("dog_en_us_female");
    expect(plan.speakingLanguage).toBe("en-US");
  });
});

describe("parseBuddySwitchArgs", () => {
  it("drops invalid fields", () => {
    expect(
      parseBuddySwitchArgs({ animal: "dragon", gender: "male", tone: "meh", lang: "fr" }),
    ).toEqual({ gender: "male" });
  });
});

describe("fixBuddySwitchTranscript", () => {
  it("rewrites mailbox / switch-to-mail as male fox", () => {
    expect(fixBuddySwitchTranscript("Can you switch to mailbox?")).toBe(
      "Can you switch to male fox?",
    );
    expect(fixBuddySwitchTranscript("Can you switch to the mail?")).toBe(
      "Can you switch to male fox?",
    );
    expect(fixBuddySwitchTranscript("It's to Mailbox.")).toBe("It's to male fox.");
  });

  it("leaves ordinary mail talk alone", () => {
    expect(fixBuddySwitchTranscript("Did you check the mail?")).toBe("Did you check the mail?");
  });
});

describe("needsBuddySwitch", () => {
  it("detects clear switch asks", () => {
    expect(needsBuddySwitch("switch to the fox")).toBe(true);
    expect(needsBuddySwitch("become a rude panda")).toBe(true);
    expect(needsBuddySwitch("zmień na psa")).toBe(true);
    expect(needsBuddySwitch("Can you switch to mailbox?")).toBe(true);
    expect(needsBuddySwitch("switch gender")).toBe(true);
    expect(needsBuddySwitch("switch animal to fox")).toBe(true);
    expect(needsBuddySwitch("switch tone to rude")).toBe(true);
  });

  it("ignores deflection and roster asks", () => {
    expect(needsBuddySwitch("ask the fox")).toBe(false);
    expect(needsBuddySwitch("are there other animals?")).toBe(false);
  });
});

describe("inferBuddySwitchPatch", () => {
  it("parses magic phrases without the LLM", () => {
    expect(inferBuddySwitchPatch("switch animal to fox", base)).toEqual({ animal: "fox" });
    expect(inferBuddySwitchPatch("switch gender", base)).toEqual({ gender: "female" });
    expect(inferBuddySwitchPatch("be a male fox", { ...base, gender: "female" })).toEqual({
      animal: "fox",
      gender: "male",
    });
    expect(inferBuddySwitchPatch("switch tone to rude", base)).toEqual({ tone: "rude" });
    expect(inferBuddySwitchPatch("Can you switch to mailbox?", base)).toEqual({
      animal: "fox",
      gender: "male",
    });
  });

  it("returns null when nothing concrete to change", () => {
    expect(inferBuddySwitchPatch("switch animal", base)).toBeNull();
    expect(inferBuddySwitchPatch("hello there", base)).toBeNull();
  });
});

describe("roster prompt", () => {
  it("tells the buddy about other animals and switch_buddy", async () => {
    const { toneSystemPrompt } = await import("./persona.js");
    const prompt = toneSystemPrompt({
      buddyId: "b",
      displayName: "Buddy",
      animal: "cat",
      gender: "male",
      tone: "rude",
      speakingLanguage: "en-GB",
      voiceProviderVoiceId: "v",
      proactivePerDay: 1,
      webSearchEnabled: true,
      brainMode: "buddy",
      homeCity: "",
      quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
    });
    expect(prompt).toMatch(/Roster:/);
    expect(prompt).toMatch(/switch_buddy/);
    expect(prompt).toMatch(/ask the fox/);
    expect(prompt).toMatch(/switch gender/);
    expect(prompt).toMatch(/Never change language/);
  });
});
