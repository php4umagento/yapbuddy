import { describe, expect, it } from "vitest";
import { otaUpdatedLine, otaUpdatingLine } from "./otaAnnounce.js";

describe("otaAnnounce", () => {
  it("mentions updating and optional target version", () => {
    expect(otaUpdatingLine("en").toLowerCase()).toMatch(/updat/);
    expect(otaUpdatingLine("pl").toLowerCase()).toMatch(/aktualiz/);
    expect(otaUpdatingLine("en", "0.3.97")).toMatch(/0\.3\.97/);
    expect(otaUpdatingLine("pl", "0.3.97")).toMatch(/0\.3\.97/);
  });

  it("mentions success and optional version", () => {
    expect(otaUpdatedLine("en", "0.3.8").toLowerCase()).toMatch(/0\.3\.8/);
    expect(otaUpdatedLine("en").toLowerCase()).toMatch(/update|back|new/);
  });
});
