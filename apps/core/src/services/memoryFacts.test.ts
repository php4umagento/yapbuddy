import { describe, expect, it } from "vitest";
import {
  briefFromFacts,
  briefResidue,
  extractFacts,
  foldTurnsIntoBrief,
  mergeFactsIntoBrief,
  parseBriefFacts,
  preferFactsThenRest,
  tailWithinBudget,
} from "./memoryFacts.js";

describe("memoryFacts", () => {
  it("extracts name and city", () => {
    const facts = extractFacts("Hi, my name is Alex and I live in London.");
    expect(facts.some((f) => f.key === "name" && f.value === "Alex")).toBe(true);
    expect(facts.some((f) => f.key === "lives" && /London/i.test(f.value))).toBe(true);
  });

  it("skips I'm-state false positives for name", () => {
    expect(extractFacts("I'm tired today.").some((f) => f.key === "name")).toBe(false);
    expect(extractFacts("I'm fine.").some((f) => f.key === "name")).toBe(false);
    expect(extractFacts("I'm Hello").some((f) => f.key === "name")).toBe(false);
  });

  it("extracts FR name/city, likes, works, dislikes", () => {
    expect(extractFacts("Je m'appelle Sophie.").some((f) => f.key === "name" && f.value === "Sophie")).toBe(
      true,
    );
    expect(extractFacts("J'habite à Paris.").some((f) => f.key === "lives" && /Paris/i.test(f.value))).toBe(
      true,
    );
    expect(extractFacts("I work at Acme.").some((f) => f.key === "works" && /Acme/i.test(f.value))).toBe(
      true,
    );
    expect(extractFacts("I don't like anchovies.").some((f) => f.key === "dislikes")).toBe(true);
  });

  it("merges facts into brief", () => {
    const brief = mergeFactsIntoBrief("User: hello", [
      { key: "name", value: "Alex" },
      { key: "lives", value: "London" },
    ]);
    expect(brief).toMatch(/name: Alex/);
    expect(brief).toMatch(/lives: London/);
    expect(brief).toMatch(/User: hello/);
  });

  it("keeps structured facts when folding long dialogue", () => {
    const existing = "name: Alex · lives: London · User: old chatter";
    const older = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      text: `pad ${i} ${"x".repeat(80)}`,
    }));
    const folded = foldTurnsIntoBrief(existing, older, 400);
    expect(folded).toMatch(/name: Alex/);
    expect(folded).toMatch(/lives: London/);
    expect(folded.length).toBeLessThanOrEqual(400);
  });

  it("parses brief facts", () => {
    expect(parseBriefFacts("name: Alex · lives: London · User: hi")).toEqual({
      name: "Alex",
      lives: "London",
    });
  });

  it("splits residue and rebuilds brief for the Memory panel", () => {
    const brief = "name: Alex · lives: London · User: hi there";
    expect(briefResidue(brief)).toBe("User: hi there");
    const rebuilt = briefFromFacts({ name: "Alex", likes: "tea" }, "User: hi there");
    expect(rebuilt).toMatch(/name: Alex/);
    expect(rebuilt).toMatch(/likes: tea/);
    expect(rebuilt).toMatch(/User: hi there/);
    expect(rebuilt).not.toMatch(/lives:/);
  });

  it("does not start the brief mid-word when truncating dialogue", () => {
    const rest =
      "Buddy: coś tam rozkręcił absurdu. · User: Czarowy · Buddy: Knock knock. It's your buddy.";
    const out = preferFactsThenRest([], rest.split(/\s*·\s*/), 60);
    expect(out.startsWith("e ")).toBe(false);
    expect(out).not.toMatch(/^[^A-Z·]*rozkręcił/i);
    expect(out.length).toBeLessThanOrEqual(60);
  });

  it("tailWithinBudget cuts on segment boundaries", () => {
    const s = "aaa · User: hello · Buddy: world";
    expect(tailWithinBudget(s, 20)).toMatch(/^(User:|Buddy:)/);
  });
});
