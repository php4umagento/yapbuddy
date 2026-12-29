import { describe, expect, it } from "vitest";
import { assertAuthSafety, basicTelemetryAllowed, loadEnv } from "./index.js";

describe("basicTelemetryAllowed", () => {
  it("selfhost follows TELEMETRY_MODE only", () => {
    const off = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "selfhosted",
      TELEMETRY_MODE: "off",
    });
    expect(basicTelemetryAllowed(off)).toBe(false);
    const on = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "selfhosted",
      TELEMETRY_MODE: "basic",
    });
    expect(basicTelemetryAllowed(on)).toBe(true);
  });

  it("hosted requires consent even when mode=basic", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "hosted",
      TELEMETRY_MODE: "basic",
      NODE_ENV: "development",
      ALLOW_HOSTED_DEV: "1",
    });
    expect(basicTelemetryAllowed(env)).toBe(false);
    expect(basicTelemetryAllowed(env, { telemetryConsentedAt: new Date() })).toBe(true);
  });
});

describe("assertAuthSafety LOG_SPEECH", () => {
  it("blocks LOG_SPEECH in production", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      LOG_SPEECH: "1",
      NODE_ENV: "production",
    });
    expect(() => assertAuthSafety(env)).toThrow(/LOG_SPEECH/);
  });
});
