import { describe, expect, it } from "vitest";
import { hasAgeAttestation, MIN_USER_AGE } from "./ageGate.js";

describe("ageGate", () => {
  it("locks floor at 17", () => {
    expect(MIN_USER_AGE).toBe(17);
  });

  it("detects attestation", () => {
    expect(hasAgeAttestation({ ageAttestedAt: null })).toBe(false);
    expect(hasAgeAttestation({ ageAttestedAt: new Date() })).toBe(true);
  });
});
