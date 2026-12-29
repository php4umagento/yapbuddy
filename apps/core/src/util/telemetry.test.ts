import { describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { allowBasicTelemetry } from "./telemetry.js";

describe("allowBasicTelemetry", () => {
  it("selfhost honors TELEMETRY_MODE", () => {
    const off = loadEnv({ BETTER_AUTH_SECRET: "x".repeat(32), TELEMETRY_MODE: "off" });
    expect(allowBasicTelemetry(off)).toBe(false);
    const on = loadEnv({ BETTER_AUTH_SECRET: "x".repeat(32), TELEMETRY_MODE: "basic" });
    expect(allowBasicTelemetry(on)).toBe(true);
  });

  it("hosted needs consent", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "hosted",
      TELEMETRY_MODE: "basic",
      NODE_ENV: "development",
      ALLOW_HOSTED_DEV: "1",
    });
    expect(allowBasicTelemetry(env, { telemetryConsentedAt: null })).toBe(false);
    expect(allowBasicTelemetry(env, { telemetryConsentedAt: new Date() })).toBe(true);
  });
});
