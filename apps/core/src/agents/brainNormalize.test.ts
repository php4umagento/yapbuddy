import { brainModeFor, normalizeBrain } from "@yapbuddy/protocol";
import { describe, expect, it } from "vitest";

describe("normalizeBrain", () => {
  it("maps legacy brainMode=agent to hermes two_way", () => {
    expect(normalizeBrain({ brainMode: "agent" })).toEqual({
      backend: "hermes",
      direction: "two_way",
    });
  });

  it("defaults webhook to one_way and agents to two_way", () => {
    expect(normalizeBrain({ brainBackend: "webhook" }).direction).toBe("one_way");
    expect(normalizeBrain({ brainBackend: "hermes" }).direction).toBe("two_way");
    expect(normalizeBrain({ brainBackend: "openclaw" }).direction).toBe("two_way");
    expect(normalizeBrain({ brainBackend: "pipedream" }).direction).toBe("two_way");
  });

  it("keeps an explicit direction for agent backends", () => {
    expect(normalizeBrain({ brainBackend: "hermes", brainDirection: "one_way" })).toEqual({
      backend: "hermes",
      direction: "one_way",
    });
  });

  it("ignores direction for buddy and falls back to buddy on junk", () => {
    expect(normalizeBrain({ brainBackend: "buddy", brainDirection: "one_way" }).direction).toBe(
      "two_way",
    );
    expect(normalizeBrain({ brainMode: "nonsense" }).backend).toBe("buddy");
    expect(normalizeBrain({}).backend).toBe("buddy");
  });

  it("prefers brainBackend over legacy brainMode", () => {
    expect(normalizeBrain({ brainMode: "agent", brainBackend: "openclaw" }).backend).toBe(
      "openclaw",
    );
  });

  it("derives coarse brainMode for old clients", () => {
    expect(brainModeFor("buddy")).toBe("buddy");
    expect(brainModeFor("webhook")).toBe("agent");
  });
});
