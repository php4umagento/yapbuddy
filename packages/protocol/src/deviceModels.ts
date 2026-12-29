import { z } from "zod";

/**
 * Hardware SKU slug (`clients.kind` stays the client class, e.g. "stick").
 * Must mirror `firmware/products.json` — enforced by deviceModels.test.ts.
 */
export const DEVICE_MODELS = {
  "stick-s3": {
    displayName: "M5StickS3",
    pioEnv: "m5stick-s3-release",
    devPioEnv: "m5stick-s3",
    kind: "stick",
    chipFamily: "ESP32-S3",
    default: true,
  },
  "amoled-216": {
    displayName: "Waveshare AMOLED 2.16",
    pioEnv: "amoled-216-release",
    devPioEnv: "amoled-216",
    kind: "stick",
    chipFamily: "ESP32-S3",
  },
} as const satisfies Record<
  string,
  {
    displayName: string;
    pioEnv: string;
    devPioEnv?: string;
    kind: string;
    chipFamily: string;
    default?: boolean;
  }
>;

export type KnownDeviceModel = keyof typeof DEVICE_MODELS;

/** Devices that predate `deviceModel` on the wire are all M5StickS3. */
export const DEFAULT_DEVICE_MODEL: KnownDeviceModel = "stick-s3";

/** Lowercase slug: letters, digits, dashes. Unknown slugs parse so new boards can roll out before Core knows them. */
export const deviceModelSchema = z
  .string()
  .min(2)
  .max(32)
  .regex(/^[a-z0-9][a-z0-9-]*$/);

export function isKnownDeviceModel(model: string): model is KnownDeviceModel {
  return Object.prototype.hasOwnProperty.call(DEVICE_MODELS, model);
}

/** Null/blank/invalid → default model. */
export function normalizeDeviceModel(model: string | null | undefined): string {
  const m = (model ?? "").trim().toLowerCase();
  return deviceModelSchema.safeParse(m).success ? m : DEFAULT_DEVICE_MODEL;
}

/** Human name for UI; null/legacy → default model, unknown slugs show as-is. */
export function deviceModelLabel(model: string | null | undefined): string {
  const m = normalizeDeviceModel(model);
  return isKnownDeviceModel(m) ? DEVICE_MODELS[m].displayName : m;
}

/** Catalog entries for pickers, default model first. */
export function listDeviceModels(): Array<{ id: KnownDeviceModel; displayName: string; chipFamily: string }> {
  return (Object.keys(DEVICE_MODELS) as KnownDeviceModel[])
    .sort((a, b) => Number(b === DEFAULT_DEVICE_MODEL) - Number(a === DEFAULT_DEVICE_MODEL) || a.localeCompare(b))
    .map((id) => ({ id, displayName: DEVICE_MODELS[id].displayName, chipFamily: DEVICE_MODELS[id].chipFamily }));
}

/** What the device on USB reports to /setup/flash. `legacy` = pre-0.3.101 firmware (no model on the wire, always stick-s3). */
export type UsbDeviceInfo = {
  model: string;
  fw: string | null;
  legacy: boolean;
  /** Stick chip id from `hw=` (0.3.103+). */
  hardwareId?: string | null;
};

/**
 * Parse the web-flash serial line `YBREADY|YBINFO model=<slug> fw=<ver> [hw=<id>]`.
 * Bare `YBREADY` (older firmware) → legacy default model. Anything else → null.
 */
export function parseUsbDeviceInfo(line: string): UsbDeviceInfo | null {
  const m = /^(YBREADY|YBINFO)\b(.*)$/.exec(line.trim());
  if (!m) return null;
  const fields = new Map(
    m[2]!
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((kv) => {
        const i = kv.indexOf("=");
        return i > 0 ? ([kv.slice(0, i), kv.slice(i + 1)] as const) : ([kv, ""] as const);
      }),
  );
  const rawModel = (fields.get("model") ?? "").toLowerCase();
  const fw = fields.get("fw") || null;
  const hwRaw = (fields.get("hw") ?? "").trim().toUpperCase();
  const hardwareId = /^[0-9A-F]{4,12}$/.test(hwRaw) ? hwRaw : null;
  if (!rawModel) return { model: DEFAULT_DEVICE_MODEL, fw, legacy: true, hardwareId };
  if (!deviceModelSchema.safeParse(rawModel).success) return null;
  return { model: rawModel, fw, legacy: false, hardwareId };
}

/** Throws unless the slug is in the shipped catalog (publish-time guard). */
export function assertDeviceModel(model: string): KnownDeviceModel {
  if (!isKnownDeviceModel(model)) throw new Error(`unknown_device_model:${model}`);
  return model;
}

/** MinIO object key for an OTA app image. */
export function firmwareObjectKey(deviceModel: string, version: string): string {
  if (!/^v?[0-9A-Za-z.+-]+$/.test(version)) throw new Error(`invalid_firmware_version:${version}`);
  return `firmware/${deviceModelSchema.parse(deviceModel)}/${version}/firmware.bin`;
}

/** Web-flash (ESP Web Tools) manifest path served by apps/web. */
export function webFlashManifestPath(deviceModel: string = DEFAULT_DEVICE_MODEL): string {
  return `/firmware/${deviceModelSchema.parse(deviceModel)}/manifest.json`;
}
