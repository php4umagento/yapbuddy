import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  normalizePairingCodeInput,
  pairingCodeSchema,
  normalizeTone,
  parseClientMessage,
  parseServerMessage,
  personaSchema,
  toneSchema,
} from "./messages.js";

const persona = {
  buddyId: "buddy_1",
  displayName: "Buddy",
  animal: "fox" as const,
  gender: "male" as const,
  tone: "funny" as const,
  speakingLanguage: "en" as const,
  voiceProviderVoiceId: "default",
  proactivePerDay: 2 as const,
  homeCity: "",
  quietHours: { start: "22:00", end: "08:00", tz: "Europe/Warsaw" },
};

describe("protocol contracts", () => {
  it("round-trips session.hello", () => {
    const msg = parseClientMessage({
      v: PROTOCOL_VERSION,
      type: "session.hello",
      kind: "web",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
    });
    expect(msg.type).toBe("session.hello");
  });

  it("accepts session.hello audioUplink offer", () => {
    const msg = parseClientMessage({
      v: PROTOCOL_VERSION,
      type: "session.hello",
      kind: "stick",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
      audioUplink: { formats: ["opus", "pcm_s16le"], sampleRate: 16_000, frameDurationMs: 60 },
    });
    expect(msg.type).toBe("session.hello");
    if (msg.type === "session.hello") {
      expect(msg.audioUplink?.formats).toEqual(["opus", "pcm_s16le"]);
      expect(msg.audioUplink?.frameDurationMs).toBe(60);
    }
  });

  it("accepts the new pairing code and the previous firmware's hexadecimal code", () => {
    expect(pairingCodeSchema.parse(normalizePairingCodeInput("7k3mp-\n8d4wx"))).toBe("7K3MP8D4WX");
    expect(pairingCodeSchema.parse("123456ABCDEF")).toBe("123456ABCDEF");
    for (const glyph of ["I", "L", "O", "U"]) {
      expect(pairingCodeSchema.safeParse(glyph + "K3MP8D4WX").success).toBe(false);
    }
  });

  it("rejects bad pair code", () => {
    expect(() =>
      parseClientMessage({
        v: PROTOCOL_VERSION,
        type: "pair.start",
        code: "12",
      }),
    ).toThrow();
  });

  it("accepts persona schema", () => {
    const parsed = personaSchema.parse(persona);
    expect(parsed.animal).toBe("fox");
    expect(parsed.onboardingStatus).toBe("needed");
  });

  it("defaults softMode to false", () => {
    expect(personaSchema.parse(persona).softMode).toBe(false);
    expect(personaSchema.parse({ ...persona, softMode: true }).softMode).toBe(true);
  });

  it("maps legacy annoying tone to grumpy", () => {
    expect(normalizeTone("annoying")).toBe("grumpy");
    expect(normalizeTone("grumpy")).toBe("grumpy");
    expect(normalizeTone("nope")).toBe("funny");
    expect(toneSchema.parse("grumpy")).toBe("grumpy");
    expect(
      personaSchema.parse({ ...persona, tone: "grumpy" }).tone,
    ).toBe("grumpy");
  });

  it("accepts onboarding.skip", () => {
    const msg = parseClientMessage({
      v: PROTOCOL_VERSION,
      type: "onboarding.skip",
    });
    expect(msg.type).toBe("onboarding.skip");
  });

  it("accepts persona.onboardingStatus", () => {
    expect(
      personaSchema.parse({ ...persona, onboardingStatus: "asking_city" }).onboardingStatus,
    ).toBe("asking_city");
  });

  it("round-trips session.welcome", () => {
    const msg = parseServerMessage({
      v: PROTOCOL_VERSION,
      type: "session.welcome",
      buddy: persona,
      capabilities: { ota: true, plugins: true, billingRequired: false },
      clientId: "client_1",
    });
    expect(msg.type).toBe("session.welcome");
  });

  it("accepts session.welcome capabilities.audioUplink", () => {
    const msg = parseServerMessage({
      v: PROTOCOL_VERSION,
      type: "session.welcome",
      buddy: persona,
      capabilities: { ota: true, plugins: true, billingRequired: false, audioUplink: "opus" },
      clientId: "client_1",
    });
    expect(msg.type).toBe("session.welcome");
    if (msg.type === "session.welcome") {
      expect(msg.capabilities.audioUplink).toBe("opus");
    }
  });

  it("accepts face.state happy and sad", () => {
    for (const state of ["happy", "sad"] as const) {
      const msg = parseServerMessage({
        v: PROTOCOL_VERSION,
        type: "face.state",
        state,
      });
      expect(msg.type).toBe("face.state");
      if (msg.type === "face.state") expect(msg.state).toBe(state);
    }
  });

  it("accepts usage.updated", () => {
    const msg = parseServerMessage({
      v: PROTOCOL_VERSION,
      type: "usage.updated",
      usage: {
        plan: "trial",
        periodRemaining: 5,
        periodLimit: 20,
        dayRemaining: 70,
        dayLimit: 80,
        bonusTurns: 0,
        nearLimit: false,
        allowed: true,
      },
    });
    expect(msg.type).toBe("usage.updated");
  });

  it("ignores unknown by requiring discriminant", () => {
    expect(() => parseClientMessage({ v: 1, type: "nope" })).toThrow();
  });

  it("accepts time.sync for Stick wall clock", () => {
    const msg = parseServerMessage({
      v: PROTOCOL_VERSION,
      type: "time.sync",
      unixSec: 1_700_000_000,
      offsetMin: 60,
      tz: "Europe/Warsaw",
    });
    expect(msg.type).toBe("time.sync");
    if (msg.type === "time.sync") expect(msg.offsetMin).toBe(60);
  });
});
