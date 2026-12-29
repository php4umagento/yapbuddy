import { describe, expect, it } from "vitest";
import { isStickPowerAsk, stickPowerHint } from "./stickHardware.js";

describe("isStickPowerAsk", () => {
  it("flags power-off questions", () => {
    expect(isStickPowerAsk("How do I turn you off?")).toBe(true);
    expect(isStickPowerAsk("How to switch the Stick off")).toBe(true);
    expect(isStickPowerAsk("Jak cię wyłączyć?")).toBe(true);
  });

  it("skips unrelated", () => {
    expect(isStickPowerAsk("What's the weather?")).toBe(false);
    expect(isStickPowerAsk("Turn off the kitchen lights")).toBe(false);
  });
});

describe("stickPowerHint", () => {
  it("mentions double-press left button", () => {
    const t = stickPowerHint();
    expect(t).toMatch(/Double-press/i);
    expect(t).toMatch(/left/i);
    expect(t).toMatch(/front button/i);
  });
});
