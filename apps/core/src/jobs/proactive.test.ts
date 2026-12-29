import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_DELAY_MS,
  PROACTIVE_IDLE_MS,
  PROACTIVE_MIN_GAP_MS,
  followUpLine,
  isQuietHours,
  shouldSendProactive,
  utcDay,
} from "./proactive.js";
import type { Persona } from "@yapbuddy/protocol";

const persona: Persona = {
  buddyId: "b",
  displayName: "B",
  animal: "fox",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "v",
  proactivePerDay: 2,
  homeCity: "",
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  uiTheme: "classic",
  uiBg: "black",
};

describe("proactive", () => {
  it("detects quiet hours wrapping midnight", () => {
    const night = new Date("2026-01-01T23:00:00Z");
    expect(isQuietHours(persona, night)).toBe(true);
    const day = new Date("2026-01-01T12:00:00Z");
    expect(isQuietHours(persona, day)).toBe(false);
  });

  it("reads quiet hours in the buddy timezone", () => {
    const warsaw = { ...persona, quietHours: { start: "21:00", end: "07:00", tz: "Europe/Warsaw" } };
    expect(isQuietHours(warsaw, new Date("2026-01-01T20:30:00Z"))).toBe(true); // 21:30 local
    expect(isQuietHours(warsaw, new Date("2026-01-01T06:30:00Z"))).toBe(false); // 07:30 local
  });

  it("respects daily cap", () => {
    const noon = new Date("2026-01-01T12:00:00Z");
    expect(shouldSendProactive({ persona, sentToday: 2, now: noon, online: true })).toBe(false);
    expect(shouldSendProactive({ persona, sentToday: 0, now: noon, online: true })).toBe(true);
  });

  it("allows eligibility without an online Stick (queue path)", () => {
    const noon = new Date("2026-01-01T12:00:00Z");
    expect(shouldSendProactive({ persona, sentToday: 0, now: noon })).toBe(true);
    expect(shouldSendProactive({ persona, sentToday: 0, now: noon, online: false })).toBe(false);
  });

  it("requires inactivity and gap", () => {
    const now = new Date("2026-01-01T15:00:00Z");
    const recentUser = new Date(now.getTime() - 30 * 60 * 1000);
    expect(
      shouldSendProactive({
        persona,
        sentToday: 0,
        now,
        lastUserAt: recentUser,
        online: true,
      }),
    ).toBe(false);

    const oldUser = new Date(now.getTime() - PROACTIVE_IDLE_MS - 1);
    const recentNudge = new Date(now.getTime() - 60 * 60 * 1000);
    expect(
      shouldSendProactive({
        persona,
        sentToday: 0,
        now,
        lastUserAt: oldUser,
        lastProactiveAt: recentNudge,
        online: true,
      }),
    ).toBe(false);

    const oldNudge = new Date(now.getTime() - PROACTIVE_MIN_GAP_MS - 1);
    expect(
      shouldSendProactive({
        persona,
        sentToday: 1,
        now,
        lastUserAt: oldUser,
        lastProactiveAt: oldNudge,
        online: true,
      }),
    ).toBe(true);
  });

  it("skips when offline", () => {
    expect(
      shouldSendProactive({
        persona,
        sentToday: 0,
        now: new Date("2026-01-01T12:00:00Z"),
        online: false,
      }),
    ).toBe(false);
  });

  it("exports spacing constants", () => {
    expect(PROACTIVE_IDLE_MS).toBeGreaterThan(0);
    expect(PROACTIVE_MIN_GAP_MS).toBeGreaterThan(PROACTIVE_IDLE_MS);
    expect(FOLLOW_UP_DELAY_MS).toBe(15 * 60 * 1000);
    expect(utcDay(new Date("2026-06-01T12:00:00Z"))).toBe("2026-06-01");
  });

  it("followUpLine returns a non-empty tone line", () => {
    const line = followUpLine(persona);
    expect(line.length).toBeGreaterThan(5);
  });
});
