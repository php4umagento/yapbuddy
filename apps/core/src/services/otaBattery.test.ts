import { describe, expect, it } from "vitest";
import {
  OTA_MIN_BATTERY_PCT,
  keepPendingOtaAfterFailedDelivery,
  stickBatteryAllowsOta,
} from "./otaBattery.js";

describe("stickBatteryAllowsOta", () => {
  it("allows unknown battery", () => {
    expect(stickBatteryAllowsOta(null)).toBe(true);
    expect(stickBatteryAllowsOta(undefined)).toBe(true);
  });

  it("requires min percent", () => {
    expect(stickBatteryAllowsOta(OTA_MIN_BATTERY_PCT - 1)).toBe(false);
    expect(stickBatteryAllowsOta(OTA_MIN_BATTERY_PCT)).toBe(true);
    expect(stickBatteryAllowsOta(100)).toBe(true);
  });
});

describe("keepPendingOtaAfterFailedDelivery", () => {
  it("keeps the queue when battery is known and below the floor", () => {
    expect(keepPendingOtaAfterFailedDelivery(OTA_MIN_BATTERY_PCT - 1)).toBe(true);
  });

  it("drops the queue when battery is unknown or high enough", () => {
    expect(keepPendingOtaAfterFailedDelivery(null)).toBe(false);
    expect(keepPendingOtaAfterFailedDelivery(OTA_MIN_BATTERY_PCT)).toBe(false);
  });
});
