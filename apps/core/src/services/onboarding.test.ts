import { describe, expect, it } from "vitest";
import {
  onboardingActive,
  parseName,
  userProfileFromBuddy,
  wantsOnboardingSkip,
} from "./onboarding.js";

describe("onboarding helpers", () => {
  it("treats mid-flow statuses as active", () => {
    expect(onboardingActive("needed")).toBe(true);
    expect(onboardingActive("asking_name")).toBe(true);
    expect(onboardingActive("asking_city")).toBe(true);
    expect(onboardingActive("asking_likes")).toBe(true);
    expect(onboardingActive("done")).toBe(false);
    expect(onboardingActive("skipped")).toBe(false);
  });

  it("rejects a greeting saved as a name", () => {
    expect(parseName("I'm Hello")).toBeNull();
    expect(parseName("Hello")).toBeNull();
    expect(parseName("Alex")).toBe("Alex");
  });

  it("detects skip phrases across languages", () => {
    expect(wantsOnboardingSkip("skip")).toBe(true);
    expect(wantsOnboardingSkip("not now")).toBe(true);
    expect(wantsOnboardingSkip("pomiń")).toBe(true);
    expect(wantsOnboardingSkip("plus tard")).toBe(true);
    expect(wantsOnboardingSkip("saltar")).toBe(true);
    expect(wantsOnboardingSkip("छोड़ो")).toBe(true);
    // zh/ja speaking tracks are retired (map to en-GB) — no Chinese skip phrase.
    expect(wantsOnboardingSkip("跳过")).toBe(false);
    expect(wantsOnboardingSkip("My name is Alex")).toBe(false);
  });

  it("catches STT mishearings of a lone skip, but not real answers", () => {
    expect(wantsOnboardingSkip("Keep.")).toBe(true);
    expect(wantsOnboardingSkip("Steep")).toBe(true);
    expect(wantsOnboardingSkip("Skipped!")).toBe(true);
    expect(wantsOnboardingSkip("I like to keep fit")).toBe(false);
  });

  it("builds agent profile from brief + homeCity", () => {
    const profile = userProfileFromBuddy({
      homeCity: "Warsaw",
      memoryBrief: "name: Alex · likes: coffee · dislikes: traffic",
      onboardingStatus: "done",
    });
    expect(profile).toEqual({
      name: "Alex",
      homeCity: "Warsaw",
      likes: "coffee",
      dislikes: "traffic",
      onboardingStatus: "done",
    });
  });

  it("falls back homeCity from lives fact", () => {
    const profile = userProfileFromBuddy({
      homeCity: "",
      memoryBrief: "name: Ana · lives: Mexico City",
      onboardingStatus: "asking_likes",
    });
    expect(profile.homeCity).toBe("Mexico City");
    expect(profile.name).toBe("Ana");
  });
});
