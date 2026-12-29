import { describe, expect, it } from "vitest";
import { captionChunks, captionHoldMs, scrubCaptionText } from "./captions.js";

describe("captionChunks", () => {
  it("splits long text into readable lines", () => {
    const text =
      "I am your pocket buddy and I remember what you said about coffee this morning.";
    const lines = captionChunks(text, 28);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toContain("pocket buddy");
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(28);
  });

  it("default chunk width fits about two Stick rows", () => {
    const text =
      "I am your pocket buddy and I remember what you said about coffee this morning.";
    const lines = captionChunks(text);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(44);
    expect(lines.length).toBeLessThan(captionChunks(text, 28).length);
  });

  it("strips emoji before chunking", () => {
    expect(scrubCaptionText("Hello 😺 there")).toBe("Hello there");
    expect(captionChunks("Hi 🎉 buddy 😎", 28).join(" ")).toBe("Hi buddy");
  });

  it("paces holds to audio duration", () => {
    const holds = captionHoldMs(["Hi there", "friend"], 2000);
    expect(holds.reduce((a, b) => a + b, 0)).toBe(2000);
  });

  it("strips ElevenLabs audio tags", () => {
    expect(scrubCaptionText("[sighs] Not again.")).toBe("Not again.");
  });

  it("prefers sentence boundaries", () => {
    const lines = captionChunks("Short one. Then a second sentence here.", 28);
    expect(lines[0]).toMatch(/Short one/);
    expect(lines.join(" ")).toContain("second sentence");
  });
});
