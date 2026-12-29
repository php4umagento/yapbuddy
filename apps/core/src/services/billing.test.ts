import { describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { computeUsage } from "./billing.js";

const hosted = () =>
  loadEnv({
    DEPLOY_MODE: "hosted",
    NODE_ENV: "development",
    ALLOW_HOSTED_DEV: "1",
    BETTER_AUTH_SECRET: "x".repeat(32),
    HOSTED_TRIAL_TURNS: "20",
    HOSTED_SUB_TURNS_MONTH: "300",
    HOSTED_DAILY_CAP: "80",
    HOSTED_NEAR_LIMIT_RATIO: "0.85",
  });

const attested = {
  ageAttestedAt: new Date("2026-01-01T00:00:00Z"),
  legalAcceptedAt: new Date("2026-01-01T00:00:00Z"),
  cloudAiConsentedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("computeUsage", () => {
  it("selfhosted never blocks", () => {
    const env = loadEnv({ DEPLOY_MODE: "selfhosted", BETTER_AUTH_SECRET: "x".repeat(32) });
    const u = computeUsage(
      {
        plan: "trial",
        entitlementActive: false,
        turnsUsedPeriod: 9999,
        turnsUsedDay: 9999,
        bonusTurns: 0,
        ageAttestedAt: null,
      },
      env,
    );
    expect(u.allowed).toBe(true);
  });

  it("blocks hosted without 17+ attestation", () => {
    const u = computeUsage(
      {
        plan: "trial",
        entitlementActive: false,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        ageAttestedAt: null,
      },
      hosted(),
    );
    expect(u.allowed).toBe(false);
    expect(u.blockReason).toBe("age_required");
  });

  it("blocks hosted without Terms acceptance", () => {
    const u = computeUsage(
      {
        plan: "trial",
        entitlementActive: false,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        ageAttestedAt: new Date("2026-01-01T00:00:00Z"),
        legalAcceptedAt: null,
        cloudAiConsentedAt: null,
      },
      hosted(),
    );
    expect(u.allowed).toBe(false);
    expect(u.blockReason).toBe("legal_required");
  });

  it("blocks hosted without cloud-AI consent", () => {
    const u = computeUsage(
      {
        plan: "trial",
        entitlementActive: true,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        ageAttestedAt: new Date("2026-01-01T00:00:00Z"),
        legalAcceptedAt: new Date("2026-01-01T00:00:00Z"),
        cloudAiConsentedAt: null,
      },
      hosted(),
    );
    expect(u.allowed).toBe(false);
    expect(u.blockReason).toBe("cloud_ai_required");
  });

  it("blocks closed accounts before other gates", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: true,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        closedAt: new Date("2026-01-01T00:00:00Z"),
        ...attested,
      },
      hosted(),
    );
    expect(u.allowed).toBe(false);
    expect(u.blockReason).toBe("account_closed");
  });

  it("blocks trial without entitlement (no free hosted turns)", () => {
    const u = computeUsage(
      {
        plan: "trial",
        entitlementActive: false,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        ...attested,
      },
      hosted(),
    );
    expect(u.allowed).toBe(false);
    expect(u.blockReason).toBe("billing_required");
  });

  it("blocks subscriber without entitlement", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: false,
        turnsUsedPeriod: 0,
        turnsUsedDay: 0,
        bonusTurns: 0,
        ...attested,
      },
      hosted(),
    );
    expect(u.blockReason).toBe("billing_required");
  });

  it("blocks when monthly + bonus empty", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: true,
        turnsUsedPeriod: 300,
        turnsUsedDay: 10,
        bonusTurns: 0,
        ...attested,
      },
      hosted(),
    );
    expect(u.blockReason).toBe("quota_exhausted");
  });

  it("uses bonus after monthly empty", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: true,
        turnsUsedPeriod: 300,
        turnsUsedDay: 10,
        bonusTurns: 5,
        ...attested,
      },
      hosted(),
    );
    expect(u.allowed).toBe(true);
    expect(u.bonusTurns).toBe(5);
  });

  it("blocks daily cap even with monthly left", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: true,
        turnsUsedPeriod: 10,
        turnsUsedDay: 80,
        bonusTurns: 0,
        ...attested,
      },
      hosted(),
    );
    expect(u.blockReason).toBe("quota_daily");
  });

  it("flags nearLimit late in period", () => {
    const u = computeUsage(
      {
        plan: "subscriber",
        entitlementActive: true,
        turnsUsedPeriod: 260,
        turnsUsedDay: 2,
        bonusTurns: 0,
        ...attested,
      },
      hosted(),
    );
    expect(u.allowed).toBe(true);
    expect(u.nearLimit).toBe(true);
  });
});
