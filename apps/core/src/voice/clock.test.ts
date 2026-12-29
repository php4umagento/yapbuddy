import { describe, expect, it } from "vitest";
import { nowContextLine } from "./clock.js";

describe("nowContextLine", () => {
  it("includes ISO and forbids inventing dates", () => {
    const fixed = new Date("2026-11-26T19:00:00.000Z");
    const en = nowContextLine({ lang: "en", timeZone: "UTC", now: fixed });
    expect(en).toContain("2026-11-26");
    expect(en).toMatch(/do not invent/i);
    const pl = nowContextLine({ lang: "pl", timeZone: "Europe/Warsaw", now: fixed });
    expect(pl).toContain("2026-11-26");
    expect(pl).toMatch(/nie zgaduj/i);
  });
});
