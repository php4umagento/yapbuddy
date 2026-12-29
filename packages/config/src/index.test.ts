import { describe, expect, it } from "vitest";
import { assertAuthSafety, assertHostedBilling, loadEnv } from "./index.js";

describe("loadEnv", () => {
  it("loads defaults for selfhosted", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    expect(env.DEPLOY_MODE).toBe("selfhosted");
    expect(env.CORE_PORT).toBe(8081);
  });

  it("defaults WAITLIST_MODE on and accepts 0", () => {
    const base = { BETTER_AUTH_SECRET: "x".repeat(32) };
    expect(loadEnv(base).WAITLIST_MODE).toBe("1");
    expect(loadEnv({ ...base, WAITLIST_MODE: "0" }).WAITLIST_MODE).toBe("0");
  });

  it("rejects short auth secret when provided empty via coerce", () => {
    expect(() =>
      loadEnv({
        BETTER_AUTH_SECRET: "short",
      }),
    ).toThrow(/Invalid environment/);
  });
});

describe("assertAuthSafety", () => {
  it("blocks ALLOW_DEV_LOGIN in production", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      ALLOW_DEV_LOGIN: "1",
      NODE_ENV: "production",
    });
    expect(() => assertAuthSafety(env)).toThrow(/ALLOW_DEV_LOGIN/);
  });

  it("allows ALLOW_DEV_LOGIN in development", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      ALLOW_DEV_LOGIN: "1",
      NODE_ENV: "development",
    });
    expect(() => assertAuthSafety(env)).not.toThrow();
  });
});

describe("assertHostedTurnstile", () => {
  it("requires Turnstile keys for production hosted SaaS", async () => {
    const { assertHostedTurnstile } = await import("./index.js");
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "hosted",
      NODE_ENV: "production",
    });
    expect(() => assertHostedTurnstile(env)).toThrow(/TURNSTILE/);
  });
});

describe("assertHostedBilling", () => {
  it("requires webhook secret when hosted is unlocked", () => {
    const env = loadEnv({
      BETTER_AUTH_SECRET: "x".repeat(32),
      DEPLOY_MODE: "hosted",
      NODE_ENV: "development",
      ALLOW_HOSTED_DEV: "1",
      STRIPE_SECRET_KEY: "sk_test_x",
      STRIPE_PRICE_ID: "price_x",
    });
    expect(() => assertHostedBilling(env)).toThrow(/STRIPE_WEBHOOK_SECRET/);
  });
});
