import { describe, expect, it } from "vitest";
import { getStartedState } from "./getStarted";

describe("getStartedState", () => {
  it("new hosted user: subscribe is next, card shown", () => {
    const s = getStartedState({ hostedCapabilities: true, blockReason: "billing_required", sticks: [] });
    expect(s.hidden).toBe(false);
    expect(s.steps.map((x) => x.key)).toEqual(["subscribe", "device", "talk"]);
    expect(s.next).toBe("subscribe");
  });

  it("consent blocks leave subscribe incomplete", () => {
    for (const blockReason of ["age_required", "legal_required", "cloud_ai_required"]) {
      const s = getStartedState({ hostedCapabilities: true, blockReason, sticks: [] });
      expect(s.steps[0]).toEqual({ key: "subscribe", done: false });
      expect(s.next).toBe("subscribe");
    }
  });

  it("quota limits still count as subscribed", () => {
    const s = getStartedState({ hostedCapabilities: true, blockReason: "quota_daily", sticks: [] });
    expect(s.steps[0]).toEqual({ key: "subscribe", done: true });
    expect(s.next).toBe("device");
  });

  it("self-host has no subscribe step", () => {
    const s = getStartedState({ hostedCapabilities: false, sticks: [{ online: true }] });
    expect(s.steps.map((x) => x.key)).toEqual(["device", "talk"]);
    expect(s.next).toBe("talk");
  });

  it("paired but offline is flagged", () => {
    const s = getStartedState({ hostedCapabilities: false, sticks: [{ online: false }] });
    expect(s.deviceOffline).toBe(true);
  });

  it("hides once subscribed and onboarding finished or skipped, even without a device", () => {
    for (const onboardingStatus of ["done", "skipped"]) {
      const s = getStartedState({ hostedCapabilities: true, sticks: [], onboardingStatus });
      expect(s.hidden).toBe(true);
    }
    expect(getStartedState({ hostedCapabilities: true, sticks: [], onboardingStatus: "asking_city" }).hidden).toBe(
      false,
    );
  });
});
