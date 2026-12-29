import { describe, expect, it } from "vitest";
import { containsSensitiveData, luhnOk, redactSensitiveText } from "./sensitiveData.js";
import { precheckUserSpeech, sanitizeUserText } from "./safety.js";
import { extractFacts } from "../services/memoryFacts.js";

describe("sensitiveData", () => {
  it("validates Luhn", () => {
    expect(luhnOk("4111111111111111")).toBe(true); // Visa test PAN
    expect(luhnOk("4111111111111112")).toBe(false);
  });

  it("redacts card numbers and keeps normal chat", () => {
    expect(redactSensitiveText("pay with 4111 1111 1111 1111 please")).toContain("[redacted]");
    expect(redactSensitiveText("What's the weather in Warsaw?")).toBe("What's the weather in Warsaw?");
  });

  it("redacts API keys, passwords, SSN, IBAN", () => {
    expect(redactSensitiveText("key sk-abcdefghijklmnopqrstuvwxyz012345")).toContain("[redacted]");
    expect(redactSensitiveText("password: hunter2")).toContain("[redacted]");
    expect(redactSensitiveText("ssn 123-45-6789")).toContain("[redacted]");
    expect(redactSensitiveText("IBAN GB82WEST12345698765432")).toContain("[redacted]");
  });

  it("sanitizeUserText redacts before LLM/memory", () => {
    expect(sanitizeUserText("card 4111111111111111")).toContain("[redacted]");
  });

  it("does not store card-like likes as facts", () => {
    const facts = extractFacts("I like 4111111111111111");
    expect(facts.every((f) => !/\d{13}/.test(f.value))).toBe(true);
  });

  it("containsSensitiveData mirrors redaction", () => {
    expect(containsSensitiveData("hello")).toBe(false);
    expect(containsSensitiveData("4111111111111111")).toBe(true);
  });

  it("precheck blocks spoken card / secret payloads before the LLM", async () => {
    const hit = await precheckUserSpeech({ text: "my card is 4111111111111111" });
    expect(hit.blocked).toBe(true);
    expect(hit.forbiddenCategory).toBe("secrets");
    const talk = await precheckUserSpeech({ text: "remember my password please" });
    expect(talk.blocked).toBe(true);
    expect(talk.forbiddenCategory).toBe("secrets");
  });
});
