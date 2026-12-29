import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_MODEL,
  DEVICE_MODELS,
  assertDeviceModel,
  deviceModelLabel,
  firmwareObjectKey,
  isKnownDeviceModel,
  listDeviceModels,
  normalizeDeviceModel,
  parseUsbDeviceInfo,
  webFlashManifestPath,
} from "./deviceModels.js";
import { PROTOCOL_VERSION, parseClientMessage } from "./messages.js";

const catalogPath = join(import.meta.dirname, "../../../firmware/products.json");

describe("device model display helpers", () => {
  it("labels known, legacy and unknown models", () => {
    expect(deviceModelLabel("stick-s3")).toBe("M5StickS3");
    expect(deviceModelLabel("amoled-216")).toBe("Waveshare AMOLED 2.16");
    expect(deviceModelLabel(null)).toBe("M5StickS3");
    expect(deviceModelLabel("")).toBe("M5StickS3");
    // A board Core/web doesn't know yet still shows its slug, never the default name.
    expect(deviceModelLabel("future-board")).toBe("future-board");
  });

  it("lists every catalog model once, default first", () => {
    const list = listDeviceModels();
    expect(list[0]!.id).toBe(DEFAULT_DEVICE_MODEL);
    expect(list.map((m) => m.id).sort()).toEqual(Object.keys(DEVICE_MODELS).sort());
    for (const m of list) {
      expect(m.displayName).toBe(DEVICE_MODELS[m.id].displayName);
      expect(m.chipFamily).toBe(DEVICE_MODELS[m.id].chipFamily);
    }
  });
});

describe("parseUsbDeviceInfo (web-flash serial)", () => {
  it("reads model + fw from YBINFO and YBREADY", () => {
    expect(parseUsbDeviceInfo("YBINFO model=stick-s3 fw=0.3.101")).toEqual({
      model: "stick-s3",
      fw: "0.3.101",
      legacy: false,
      hardwareId: null,
    });
    expect(parseUsbDeviceInfo("  YBREADY model=future-board fw=1.0.0\r")).toEqual({
      model: "future-board",
      fw: "1.0.0",
      legacy: false,
      hardwareId: null,
    });
    expect(parseUsbDeviceInfo("YBINFO model=stick-s3 fw=0.3.103 hw=A1B2C3")).toEqual({
      model: "stick-s3",
      fw: "0.3.103",
      legacy: false,
      hardwareId: "A1B2C3",
    });
  });

  it("treats bare YBREADY (pre-0.3.101 firmware) as the legacy default model", () => {
    expect(parseUsbDeviceInfo("YBREADY")).toEqual({
      model: DEFAULT_DEVICE_MODEL,
      fw: null,
      legacy: true,
      hardwareId: null,
    });
  });

  it("ignores other lines and rejects malformed model slugs", () => {
    expect(parseUsbDeviceInfo("YBWIFI 0=Home 1= 2=")).toBeNull();
    expect(parseUsbDeviceInfo("[net] YBINFO model=stick-s3")).toBeNull();
    expect(parseUsbDeviceInfo("YBINFO model=../evil fw=1")).toBeNull();
    expect(parseUsbDeviceInfo("YBREADYX model=stick-s3")).toBeNull();
  });
});

describe("device model catalog", () => {
  it("mirrors firmware/products.json exactly", () => {
    const fromJson = JSON.parse(readFileSync(catalogPath, "utf8"));
    expect(fromJson).toEqual(DEVICE_MODELS);
  });

  it("has exactly one default and it is DEFAULT_DEVICE_MODEL", () => {
    const defaults = Object.entries(DEVICE_MODELS).filter(([, p]) => "default" in p && p.default);
    expect(defaults.map(([k]) => k)).toEqual([DEFAULT_DEVICE_MODEL]);
  });

  it("keys object storage per model so same semver never collides", () => {
    expect(firmwareObjectKey("stick-s3", "1.0.0")).toBe("firmware/stick-s3/1.0.0/firmware.bin");
    expect(firmwareObjectKey("test-board", "1.0.0")).toBe("firmware/test-board/1.0.0/firmware.bin");
    expect(firmwareObjectKey("stick-s3", "1.0.0")).not.toBe(firmwareObjectKey("test-board", "1.0.0"));
  });

  it("rejects path traversal in model or version", () => {
    expect(() => firmwareObjectKey("../x", "1.0.0")).toThrow();
    expect(() => firmwareObjectKey("stick-s3", "../1.0.0")).toThrow();
    expect(() => firmwareObjectKey("Stick S3", "1.0.0")).toThrow();
  });

  it("guards publish to shipped catalog models only", () => {
    expect(assertDeviceModel("stick-s3")).toBe("stick-s3");
    expect(() => assertDeviceModel("test-board")).toThrow(/unknown_device_model/);
    expect(isKnownDeviceModel("stick-s3")).toBe(true);
    expect(isKnownDeviceModel("toString")).toBe(false);
  });

  it("normalizes legacy/missing model to stick-s3", () => {
    expect(normalizeDeviceModel(undefined)).toBe("stick-s3");
    expect(normalizeDeviceModel(null)).toBe("stick-s3");
    expect(normalizeDeviceModel("")).toBe("stick-s3");
    expect(normalizeDeviceModel("bad slug!")).toBe("stick-s3");
    expect(normalizeDeviceModel("Test-Board")).toBe("test-board");
  });

  it("builds web flash manifest path per model", () => {
    expect(webFlashManifestPath()).toBe("/firmware/stick-s3/manifest.json");
    expect(webFlashManifestPath("test-board")).toBe("/firmware/test-board/manifest.json");
  });
});

describe("protocol deviceModel field", () => {
  const hello = {
    v: PROTOCOL_VERSION,
    type: "session.hello",
    kind: "stick",
    protocolVersion: PROTOCOL_VERSION,
    locale: "en",
  };

  it("session.hello accepts deviceModel and stays optional", () => {
    const withModel = parseClientMessage({ ...hello, deviceModel: "test-board" });
    expect(withModel.type === "session.hello" && withModel.deviceModel).toBe("test-board");
    const legacy = parseClientMessage(hello);
    expect(legacy.type === "session.hello" && legacy.deviceModel).toBeUndefined();
  });

  it("firmware.check accepts deviceModel", () => {
    const msg = parseClientMessage({
      v: PROTOCOL_VERSION,
      type: "firmware.check",
      currentVersion: "0.3.99",
      deviceModel: "stick-s3",
    });
    expect(msg.type === "firmware.check" && msg.deviceModel).toBe("stick-s3");
  });

  it("rejects malformed deviceModel", () => {
    expect(() => parseClientMessage({ ...hello, deviceModel: "x" })).toThrow();
    expect(() => parseClientMessage({ ...hello, deviceModel: "a".repeat(33) })).toThrow();
    expect(() => parseClientMessage({ ...hello, deviceModel: "Stick/S3" })).toThrow();
  });
});
