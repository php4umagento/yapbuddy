/** Stick refuses OTA below this % (see firmware/src/ota.cpp). */
export const OTA_MIN_BATTERY_PCT = 25;

/** Unknown readings defer to the Stick; known low blocks Core announce/offer. */
export function stickBatteryAllowsOta(pct: number | null | undefined): boolean {
  if (pct == null) return true;
  return pct >= OTA_MIN_BATTERY_PCT;
}

/** Battery deferral keeps the queued OTA; other failed deliveries drop it. */
export function keepPendingOtaAfterFailedDelivery(
  batteryPct: number | null | undefined,
): boolean {
  return !stickBatteryAllowsOta(batteryPct);
}
