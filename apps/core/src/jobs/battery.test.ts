import { describe, expect, it } from "vitest";
import { batteryAlert, batteryLine, shouldWarnBattery } from "./battery.js";

/** Feed readings in order; return the ones that made the buddy speak. */
function spoken(readings: number[]): number[] {
  let announced: number | undefined;
  return readings.filter((pct) => {
    const next = batteryAlert(announced, pct);
    announced = next.announced;
    return next.speak;
  });
}

describe("battery alerts", () => {
  it("speaks once at 50, 25 and 10 despite gauge jitter", () => {
    expect(spoken([80, 51, 50, 51, 49, 26, 25, 27, 24, 11, 9, 12, 8])).toEqual([50, 25, 9]);
  });

  it("speaks once for the lowest level when several were skipped", () => {
    expect(spoken([8, 7])).toEqual([8]);
  });

  it("re-arms after charging", () => {
    expect(spoken([50, 90, 50, 25, 40, 24])).toEqual([50, 50, 25, 24]);
  });

  it("uses the buddy language and the real percentage", () => {
    expect(batteryLine("pl", 9)).toContain("9% baterii");
    expect(batteryLine("en", 25)).toContain("25%");
  });

  it("shouldWarnBattery skips while charging, mid-turn, or busyUntil", () => {
    expect(shouldWarnBattery({ charging: true })).toBe(false);
    expect(shouldWarnBattery({ turnInProgress: true })).toBe(false);
    expect(shouldWarnBattery({ busyUntil: Date.now() + 5_000, now: Date.now() })).toBe(false);
    expect(shouldWarnBattery({ busyUntil: Date.now() - 1, now: Date.now() })).toBe(true);
    expect(shouldWarnBattery({})).toBe(true);
  });
});
