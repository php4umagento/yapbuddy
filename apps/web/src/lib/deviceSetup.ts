import type { MessageKey } from "@yapbuddy/i18n";
import type { KnownDeviceModel } from "@yapbuddy/protocol";

/**
 * /setup/flash presentation per board. Build facts (pio env, chip) live in firmware/products.json;
 * this is only what the page shows. Boards without a profile get GENERIC (no S3 mock, "device" copy).
 */
export type FlashSetupProfile = {
  /** Step illustration: the M5StickS3 body + screen mock, or none. */
  preview: "stick-s3" | null;
  /** Wi‑Fi slots in firmware (kWifiSlots); fallback when the device hasn't listed them yet. */
  wifiSlots: number;
  /** Shared step copy → board-specific wording (unmapped keys render as-is). */
  copy: Partial<Record<FlashCopyKey, MessageKey>>;
  /** Devices → Pair mockup: which board body to draw, or none. */
  pairPreview: "stick-s3" | "amoled-216" | null;
  /** Devices → Pair copy, same mapping rule as `copy`. */
  pairCopy: Partial<Record<PairCopyKey, MessageKey>>;
};

export type PairCopyKey =
  | "devices.addStick"
  | "devices.addStickIntro"
  | "devices.addStepCodeTitle"
  | "devices.addStepCodeBody"
  | "devices.addStepPressTitle"
  | "devices.addStepPressBody"
  | "devices.stickCode"
  | "devices.linkStick"
  | "devices.waitingForStick";

const GENERIC_PAIR: Partial<Record<PairCopyKey, MessageKey>> = {
  "devices.addStick": "devices.generic.addStick",
  "devices.addStickIntro": "devices.generic.addStickIntro",
  "devices.addStepCodeTitle": "devices.generic.addStepCodeTitle",
  "devices.addStepCodeBody": "devices.generic.addStepCodeBody",
  "devices.addStepPressTitle": "devices.generic.addStepPressTitle",
  "devices.addStepPressBody": "devices.generic.addStepPressBody",
  "devices.stickCode": "devices.generic.stickCode",
  "devices.linkStick": "devices.generic.linkStick",
  "devices.waitingForStick": "devices.generic.waitingForStick",
};

export type FlashCopyKey =
  | "flash.wiFiListKeepsUsb"
  | "flash.flashTheImageAfterReboot"
  | "flash.openingUsbRebootOkWaiting"
  | "flash.clearAllWiFiOn"
  | "flash.sentCore"
  | "flash.visual.step1"
  | "flash.visual.wifiAdd"
  | "flash.visual.wifiSlots"
  | "flash.visual.step3"
  | "flash.visual.step4";

const GENERIC: FlashSetupProfile = {
  preview: null,
  pairPreview: null,
  pairCopy: GENERIC_PAIR,
  wifiSlots: 3,
  copy: {
    "flash.wiFiListKeepsUsb": "flash.generic.wiFiListKeepsUsb",
    "flash.flashTheImageAfterReboot": "flash.generic.flashTheImage",
    "flash.openingUsbRebootOkWaiting": "flash.generic.openingUsb",
    "flash.clearAllWiFiOn": "flash.generic.clearAllWiFi",
    "flash.sentCore": "flash.generic.sentCore",
    "flash.visual.step1": "flash.generic.visual.step1",
    "flash.visual.wifiAdd": "flash.generic.visual.wifiAdd",
    "flash.visual.wifiSlots": "flash.generic.visual.wifiSlots",
    "flash.visual.step3": "flash.generic.visual.step3",
    "flash.visual.step4": "flash.generic.visual.step4",
  },
};

const PROFILES: Partial<Record<KnownDeviceModel, FlashSetupProfile>> = {
  // Existing copy already describes the M5StickS3 screen, USB-C port and 3 slots.
  "stick-s3": { preview: "stick-s3", wifiSlots: 3, copy: {}, pairPreview: "stick-s3", pairCopy: {} },
  // Same USB/Improv/portal flow as Stick; no Stick body mock.
  "amoled-216": {
    preview: null,
    wifiSlots: 3,
    copy: GENERIC.copy,
    pairPreview: "amoled-216",
    // Its button sits on the top-right edge, not the front.
    pairCopy: { ...GENERIC_PAIR, "devices.addStepPressBody": "devices.amoled.addStepPressBody" },
  },
};

export function flashSetupProfile(model: string): FlashSetupProfile {
  return PROFILES[model as KnownDeviceModel] ?? GENERIC;
}
