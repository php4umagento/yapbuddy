import { describe, expect, it } from "vitest";
import {
  cleanNewsTitleForSpeech,
  enrichSearchQuery,
  formatSearchResultsForLlm,
} from "./webSearch.js";

describe("webSearch", () => {
  it("formats hits for the model", () => {
    const now = new Date("2026-11-26T20:00:00Z");
    const text = formatSearchResultsForLlm(
      "warsaw weather",
      [{ title: "Weather", link: "https://example.com", snippet: "12C sunny" }],
      now,
    );
    expect(text).toContain("warsaw weather");
    expect(text).toContain("12C sunny");
    expect(text).toContain("example.com");
    expect(text).toMatch(/26 November 2026/i);
  });

  it("handles empty results", () => {
    expect(formatSearchResultsForLlm("x", [], new Date("2026-11-26T12:00:00Z"))).toMatch(
      /no results/i,
    );
  });

  it("appends today's date to weak sports queries", () => {
    const now = new Date("2026-11-26T20:00:00Z");
    const q = enrichSearchQuery("Crystal Palace current match status", now);
    expect(q).toMatch(/26 November 2026/i);
    expect(q.startsWith("Crystal Palace")).toBe(true);
  });

  it("does not duplicate the year-month stamp", () => {
    const now = new Date("2026-11-26T20:00:00Z");
    const once = enrichSearchQuery("Palace vs RSO 26 November 2026", now);
    expect(once.match(/2026/g)?.length).toBe(1);
  });

  it("cleans publisher suffixes for spoken news", () => {
    expect(cleanNewsTitleForSpeech("Bridge opens | CNN")).toBe("Bridge opens");
    expect(cleanNewsTitleForSpeech("Rates rise - BBC News")).toBe("Rates rise");
  });
});
