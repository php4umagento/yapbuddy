import { describe, expect, it } from "vitest";
import { semverNewer, stickCanFetchOtaUrl } from "./firmware.js";

describe("semverNewer", () => {
  it("compares patch/minor/major", () => {
    expect(semverNewer("0.3.5", "0.3.4")).toBe(true);
    expect(semverNewer("0.3.4", "0.3.5")).toBe(false);
    expect(semverNewer("0.4.0", "0.3.9")).toBe(true);
    expect(semverNewer("1.0.0", "0.9.9")).toBe(true);
    expect(semverNewer("0.3.5", "0.3.5")).toBe(false);
    // Stringy patch: 0.3.17 > 0.3.9 numerically
    expect(semverNewer("0.3.17", "0.3.9")).toBe(true);
    expect(semverNewer("0.3.9", "0.3.17")).toBe(false);
  });

  it("ignores leading v", () => {
    expect(semverNewer("v0.3.5", "0.3.4")).toBe(true);
  });
});

describe("stickCanFetchOtaUrl", () => {
  it("allows http for any stick", () => {
    expect(stickCanFetchOtaUrl("0.3.94", "http://core.local/api/ota/bin?v=1")).toBe(true);
  });

  it("blocks https below 0.3.96", () => {
    expect(stickCanFetchOtaUrl("0.3.94", "https://staging.example/api/ota/bin")).toBe(false);
    expect(stickCanFetchOtaUrl("0.3.95", "https://staging.example/api/ota/bin")).toBe(false);
    expect(stickCanFetchOtaUrl("", "https://staging.example/api/ota/bin")).toBe(false);
    expect(stickCanFetchOtaUrl("v0.3.90", "https://staging.example/api/ota/bin")).toBe(false);
  });

  it("allows https from 0.3.96 up", () => {
    expect(stickCanFetchOtaUrl("0.3.96", "https://staging.example/api/ota/bin")).toBe(true);
    expect(stickCanFetchOtaUrl("0.3.97", "https://staging.example/api/ota/bin")).toBe(true);
    expect(stickCanFetchOtaUrl("v0.3.96", "https://staging.example/api/ota/bin")).toBe(true);
  });
});
