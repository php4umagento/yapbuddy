import { describe, expect, it } from "vitest";
import { timeSyncPayload, tzOffsetMinutes } from "./tz.js";

describe("tzOffsetMinutes", () => {
  it("is 0 for UTC", () => {
    expect(tzOffsetMinutes("UTC", new Date("2026-01-15T12:00:00Z"))).toBe(0);
  });

  it("handles Europe/Warsaw winter (+60)", () => {
    expect(tzOffsetMinutes("Europe/Warsaw", new Date("2026-01-15T12:00:00Z"))).toBe(60);
  });

  it("handles Europe/Warsaw summer (+120)", () => {
    expect(tzOffsetMinutes("Europe/Warsaw", new Date("2026-07-15T12:00:00Z"))).toBe(120);
  });

  it("handles America/New_York winter (−300)", () => {
    expect(tzOffsetMinutes("America/New_York", new Date("2026-01-15T12:00:00Z"))).toBe(-300);
  });
});

describe("timeSyncPayload", () => {
  it("includes tz and unixSec", () => {
    const p = timeSyncPayload("Europe/London", new Date("2026-03-01T00:00:00Z"));
    expect(p.tz).toBe("Europe/London");
    expect(p.unixSec).toBe(Math.floor(Date.parse("2026-03-01T00:00:00Z") / 1000));
    expect(typeof p.offsetMin).toBe("number");
  });
});
