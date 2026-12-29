import { describe, expect, it } from "vitest";
import { flashSetupProfile } from "./deviceSetup";

describe("flashSetupProfile", () => {
  it("uses the StickS3 preview and three Wi-Fi slots", () => {
    const profile = flashSetupProfile("stick-s3");
    expect(profile.preview).toBe("stick-s3");
    expect(profile.wifiSlots).toBe(3);
    expect(profile.copy).toEqual({});
  });

  it("falls back to generic copy for unknown boards", () => {
    const profile = flashSetupProfile("unknown-board");
    expect(profile.preview).toBeNull();
    expect(profile.wifiSlots).toBe(3);
    expect(profile.copy["flash.sentCore"]).toBe("flash.generic.sentCore");
  });

  it("gives each board its own pair mockup and button wording", () => {
    expect(flashSetupProfile("stick-s3").pairPreview).toBe("stick-s3");
    expect(flashSetupProfile("stick-s3").pairCopy).toEqual({});
    const amoled = flashSetupProfile("amoled-216");
    expect(amoled.pairPreview).toBe("amoled-216");
    expect(amoled.pairCopy["devices.addStepPressBody"]).toBe("devices.amoled.addStepPressBody");
    expect(amoled.pairCopy["devices.linkStick"]).toBe("devices.generic.linkStick");
    expect(flashSetupProfile("unknown-board").pairPreview).toBeNull();
  });
});
