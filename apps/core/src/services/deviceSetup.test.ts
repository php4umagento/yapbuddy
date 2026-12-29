import { describe, expect, it } from "vitest";
import { isSetupStep, SETUP_STEPS } from "./deviceSetup.js";

describe("deviceSetup steps", () => {
  it("lists the install spine", () => {
    expect(SETUP_STEPS).toContain("flash_started");
    expect(SETUP_STEPS).toContain("wifi_ok");
    expect(SETUP_STEPS).toContain("paired");
    expect(SETUP_STEPS).toContain("done");
  });

  it("accepts known steps only", () => {
    expect(isSetupStep("serial_connected")).toBe(true);
    expect(isSetupStep("hack")).toBe(false);
    expect(isSetupStep("")).toBe(false);
  });
});
