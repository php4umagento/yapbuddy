import { describe, expect, it } from "vitest";
import { hasCloudAiConsent, hasLegalAcceptance } from "./hostedConsent.js";

describe("hostedConsent", () => {
  it("treats missing timestamps as not accepted", () => {
    expect(hasLegalAcceptance({ legalAcceptedAt: null })).toBe(false);
    expect(hasCloudAiConsent({ cloudAiConsentedAt: null })).toBe(false);
  });

  it("accepts recorded timestamps", () => {
    const at = new Date("2026-01-01T00:00:00Z");
    expect(hasLegalAcceptance({ legalAcceptedAt: at })).toBe(true);
    expect(hasCloudAiConsent({ cloudAiConsentedAt: at })).toBe(true);
  });
});
