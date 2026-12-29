import { describe, expect, it } from "vitest";
import { capSpokenReply, deslopSpeech } from "./deslop.js";

describe("deslopSpeech", () => {
  it("removes em dashes", () => {
    expect(deslopSpeech("Hello — friend")).toBe("Hello, friend");
    expect(deslopSpeech("Wait–what")).toBe("Wait, what");
  });

  it("strips chat fluff and emoji", () => {
    expect(deslopSpeech("Sure, I can help 😺")).toBe("I can help");
  });

  it("caps long spoken replies", () => {
    const long =
      "One. Two. Three. Four should never be spoken in full when the squad dump gets ridiculous.";
    expect(deslopSpeech(long)).toBe("One. Two. Three.");
  });
});

describe("capSpokenReply", () => {
  it("limits sentences and chars", () => {
    expect(capSpokenReply("A. B. C. D.", { maxSentences: 2 })).toBe("A. B.");
    const many = "word ".repeat(100).trim() + ".";
    expect(capSpokenReply(many, { maxChars: 80 }).length).toBeLessThanOrEqual(80);
  });
});

describe("tone brevity", () => {
  it("prompts forbid full list recitals", async () => {
    const { toneSystemPrompt } = await import("../services/persona.js");
    const base = {
      buddyId: "b",
      displayName: "Buddy",
      animal: "cat" as const,
      gender: "male" as const,
      tone: "funny" as const,
      voiceProviderVoiceId: "v",
      proactivePerDay: 1 as const,
  homeCity: "",
      webSearchEnabled: true,
      brainMode: "buddy" as const,
      quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
    };
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en" })).toMatch(/Never recite full lists/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en" })).toMatch(/sleep there between chats/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en" })).toMatch(/Stable tastes/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en" })).toMatch(/food=/);
    const a = toneSystemPrompt({ ...base, speakingLanguage: "en" });
    const b = toneSystemPrompt({ ...base, speakingLanguage: "en" });
    expect(a.match(/food=([^;]+)/)?.[1]).toBe(b.match(/food=([^;]+)/)?.[1]);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en" })).toMatch(/ElevenLabs audio tags/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en", tone: "funny" })).toMatch(/\[pause\]/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en", tone: "sarcastic" })).toMatch(/\[sarcastic\]/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "pl", tone: "kind" })).toMatch(/\[sighs\]/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-GB", animal: "cat", gender: "female" })).toMatch(
      /Self-knowledge/,
    );
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-US", animal: "panda" })).toMatch(
      /Species: panda/,
    );
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-GB" })).toMatch(
      /Never claim you are a generic chatbot/,
    );
    expect(toneSystemPrompt({ ...base, speakingLanguage: "pl", animal: "fox" })).toMatch(
      /Nigdy nie recytuj pełnych list/,
    );
    expect(toneSystemPrompt({ ...base, speakingLanguage: "pl", animal: "fox", gender: "female" })).toMatch(
      /Wiesz kim jesteś/,
    );
    expect(toneSystemPrompt({ ...base, speakingLanguage: "es-MX" })).toMatch(/español mexicano/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "es-MX" })).toMatch(/Nunca listas/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "pl" })).toMatch(/ogórki kiszone/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "es-MX" })).toMatch(/tacos/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-GB" })).toMatch(/Cultural texture \(Britain\)/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-CA" })).toMatch(/Canadian English/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "en-CA" })).toMatch(/Tim Hortons/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "fr-CA" })).toMatch(/français canadien/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "fr-CA" })).toMatch(/poutine/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "hi" })).toMatch(/हिन्दी/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "hi" })).toMatch(/चाय/);
  });

  it("locks caveman speech across languages", async () => {
    const { toneSystemPrompt } = await import("../services/persona.js");
    const caveman = {
      buddyId: "b",
      displayName: "Ug",
      animal: "caveman" as const,
      gender: "male" as const,
      tone: "rude" as const,
      voiceProviderVoiceId: "v",
      proactivePerDay: 1 as const,
      homeCity: "",
      webSearchEnabled: true,
      brainMode: "buddy" as const,
      quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
      onboardingStatus: "done" as const,
    };
    for (const speakingLanguage of ["en-US", "pl", "fr", "es-MX", "hi"] as const) {
      const prompt = toneSystemPrompt({ ...caveman, speakingLanguage });
      expect(prompt).toMatch(/CAVEMAN SPEECH LOCK/);
      expect(prompt).toMatch(/Species: caveman/);
      expect(prompt).toMatch(/Prefer Me over I/);
      expect(prompt).toMatch(/TONE = RUDE/);
      expect(prompt).toMatch(/REQUIRED:/);
      expect(prompt).toMatch(/EXAMPLES/);
    }
    expect(
      toneSystemPrompt({ ...caveman, speakingLanguage: "en-US", tone: "funny" }),
    ).toMatch(/TONE = FUNNY/);
    expect(
      toneSystemPrompt({ ...caveman, speakingLanguage: "en-US", tone: "kind" }),
    ).toMatch(/TONE = KIND/);
    expect(
      toneSystemPrompt({ ...caveman, speakingLanguage: "en-US", tone: "sarcastic" }),
    ).toMatch(/TONE = SARCASTIC/);
    expect(
      toneSystemPrompt({ ...caveman, speakingLanguage: "en-US", tone: "grumpy" }),
    ).toMatch(/TONE = GRUMPY/);
  });

  it("keeps strong tone constitutions in every speaking language", async () => {
    const { toneSystemPrompt } = await import("../services/persona.js");
    const base = {
      buddyId: "b",
      displayName: "Buddy",
      animal: "cat" as const,
      gender: "male" as const,
      tone: "grumpy" as const,
      voiceProviderVoiceId: "v",
      proactivePerDay: 1 as const,
      homeCity: "",
      webSearchEnabled: true,
      brainMode: "buddy" as const,
      quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
      onboardingStatus: "done" as const,
    };
    const en = toneSystemPrompt({ ...base, speakingLanguage: "en-GB" });
    expect(en).toMatch(/TONE = GRUMPY/);
    expect(en).toMatch(/REQUIRED signature:/);
    expect(en).toMatch(/EXAMPLES/);
    expect(en).toMatch(/contrarian|anti-advice|Reject the plan|challenge the premise/i);
    expect(en).not.toMatch(/REQUIRED signature: double hey/);
    expect(en).not.toMatch(/needling and clingy/);

    const pl = toneSystemPrompt({ ...base, speakingLanguage: "pl" });
    expect(pl).toMatch(/TON = GRUMPY/);
    expect(pl).toMatch(/WYMAGANE:/);
    expect(pl).toMatch(/PRZYKŁADY/);

    const fr = toneSystemPrompt({ ...base, speakingLanguage: "fr" });
    expect(fr).toMatch(/TON = GRUMPY/);
    expect(fr).toMatch(/OBLIGATOIRE :/);
    expect(fr).toMatch(/EXEMPLES/);
    expect(fr).not.toMatch(/Réponse d'abord, attitude ensuite/);

    const es = toneSystemPrompt({ ...base, speakingLanguage: "es-MX" });
    expect(es).toMatch(/TONO = GRUMPY/);
    expect(es).toMatch(/OBLIGATORIO:/);
    expect(es).toMatch(/EJEMPLOS/);
    expect(es).not.toMatch(/Primero la respuesta, luego la actitud/);

    expect(toneSystemPrompt({ ...base, speakingLanguage: "hi" })).toMatch(/टोन=GRUMPY/);
    expect(toneSystemPrompt({ ...base, speakingLanguage: "hi" })).toMatch(/ज़रूरी:/);
  });

});
