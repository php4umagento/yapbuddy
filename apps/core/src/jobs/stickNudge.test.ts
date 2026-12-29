import { beforeEach, describe, expect, it } from "vitest";
import {
  composeJokeNudge,
  isJokeAsk,
  jokeTextAvoided,
  rememberBuddyJoke,
  recentBuddyJokes,
  resetJokeDecks,
  stickNudgeLine,
} from "./stickNudge.js";
import type { Persona } from "@yapbuddy/protocol";

const persona = (over: Partial<Persona> = {}): Persona => ({
  buddyId: "b",
  displayName: "Mittens",
  animal: "cat",
  gender: "male",
  tone: "funny",
  speakingLanguage: "en-GB",
  voiceProviderVoiceId: "v",
  proactivePerDay: 1,
  homeCity: "",
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "22:00", end: "08:00", tz: "UTC" },
  onboardingStatus: "done",
  ...over,
});

beforeEach(() => {
  resetJokeDecks();
});

describe("stickNudgeLine", () => {
  it("returns find lines", () => {
    const { text } = stickNudgeLine("find", "en");
    expect(text.toLowerCase()).toMatch(/here|find|voice|shake|button|desk|couch/);
  });

  it("returns native polish jokes, not English calques", () => {
    const { text } = stickNudgeLine("joke", "pl");
    expect(text.length).toBeGreaterThan(10);
    // Translated EN puns that don't work in Polish must stay out of the pool.
    expect(text.toLowerCase()).not.toMatch(/impasta|nacho|antygrawit|alfabetu|hokey/);
  });

  it("avoids repeating the same index", () => {
    const first = stickNudgeLine("hi", "en", undefined);
    const next = stickNudgeLine("hi", "en", first.index);
    expect(next.index).not.toBe(first.index);
  });
});

describe("isJokeAsk", () => {
  it("matches clear joke requests", () => {
    expect(isJokeAsk("Can you tell me a joke?")).toBe(true);
    expect(isJokeAsk("Tell me a joke")).toBe(true);
    expect(isJokeAsk("Tell me some funny joke")).toBe(true);
    expect(isJokeAsk("Another joke")).toBe(true);
    expect(isJokeAsk("Opowiedz żart")).toBe(true);
    expect(isJokeAsk("Raconte une blague")).toBe(true);
    expect(isJokeAsk("Cuéntame un chiste")).toBe(true);
  });

  it("ignores joke commentary", () => {
    expect(isJokeAsk("That was a terrible joke.")).toBe(false);
    expect(isJokeAsk("What is the weather?")).toBe(false);
  });
});

describe("composeJokeNudge", () => {
  it("returns a pool joke", () => {
    const out = composeJokeNudge({ persona: persona() });
    expect(out.source).toBe("pool");
    expect(out.text.length).toBeGreaterThan(10);
  });

  it("serves polish suchary that rely on polish wordplay", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 16; i++) {
      const out = composeJokeNudge({
        persona: persona({ buddyId: "pl_jokes", speakingLanguage: "pl" }),
        avoidTexts: [...seen],
      });
      seen.add(out.text);
    }
    const joined = [...seen].join(" | ").toLowerCase();
    expect(joined).toMatch(/napięcie|trampolina|przesadzi|pokój|warkocze/);
    expect(joined).not.toMatch(/impasta|nacho cheese|antygrawit/);
  });

  it("deals a shuffled deck — no duplicate until the pool is exhausted", () => {
    const id = "buddy_deck";
    const seen: string[] = [];
    for (let i = 0; i < 16; i++) {
      const out = composeJokeNudge({
        persona: persona({ buddyId: id }),
        avoidTexts: seen,
      });
      expect(seen).not.toContain(out.text);
      seen.push(out.text);
    }
    expect(seen).toHaveLength(16);
  });

  it("is not stuck in array order across a full deck", () => {
    // With a shuffled deck, the chance of dealing indices 0..n in order is 1/n!.
    // Assert the first four picks are not the first four pool lines in order.
    const id = "buddy_order";
    const firstFour: string[] = [];
    for (let i = 0; i < 4; i++) {
      firstFour.push(
        composeJokeNudge({
          persona: persona({ buddyId: id }),
          avoidTexts: firstFour,
        }).text,
      );
    }
    const poolOrder = [
      "I'm reading a book on anti-gravity. It's impossible to put down.",
      "Why don't scientists trust atoms? They make up everything.",
      "I only know 25 letters of the alphabet. I don't know Y.",
      "What do you call fake spaghetti? An impasta.",
    ];
    // Flaky only if shuffle returns identity for first 4 — re-roll once.
    if (firstFour.every((t, i) => t === poolOrder[i])) {
      resetJokeDecks();
      const again: string[] = [];
      for (let i = 0; i < 4; i++) {
        again.push(
          composeJokeNudge({
            persona: persona({ buddyId: `${id}_2` }),
            avoidTexts: again,
          }).text,
        );
      }
      expect(again.every((t, i) => t === poolOrder[i])).toBe(false);
    } else {
      expect(firstFour.every((t, i) => t === poolOrder[i])).toBe(false);
    }
  });

  it("skips recently spoken pool lines", () => {
    const first = composeJokeNudge({ persona: persona({ buddyId: "skip1" }) });
    const seen = new Set<string>([first.text.toLowerCase()]);
    for (let i = 0; i < 15; i++) {
      const next = composeJokeNudge({
        persona: persona({ buddyId: "skip1" }),
        avoidTexts: [...seen],
      });
      expect(seen.has(next.text.toLowerCase())).toBe(false);
      seen.add(next.text.toLowerCase());
    }
  });

  it("treats sentence-capped history as the same joke", () => {
    expect(
      jokeTextAvoided(
        "I'm reading a book on anti-gravity. It's impossible to put down.",
        ["I'm reading a book on anti-gravity. It's impossible."],
      ),
    ).toBe(true);
    const next = composeJokeNudge({
      persona: persona({ buddyId: "cap1" }),
      avoidTexts: ["I'm reading a book on anti-gravity. It's impossible."],
    });
    expect(next.text.toLowerCase()).not.toMatch(/anti-gravity/);
  });

  it("matches polish avoid texts with diacritics", () => {
    expect(
      jokeTextAvoided("Co robi elektryk na scenie? Buduje napięcie.", [
        "Co robi elektryk na scenie? Buduje napięcie.",
      ]),
    ).toBe(true);
  });

  it("cycles after the pool is exhausted without immediately repeating the last", () => {
    const seen: string[] = [];
    const id = "cycle1";
    for (let i = 0; i < 16; i++) {
      const out = composeJokeNudge({ persona: persona({ buddyId: id }), avoidTexts: seen });
      seen.push(out.text);
    }
    const again = composeJokeNudge({ persona: persona({ buddyId: id }), avoidTexts: seen });
    expect(again.text.toLowerCase()).not.toBe(seen.at(-1)!.toLowerCase());
  });

  it("remembers jokes per buddy across turns", () => {
    const id = "buddy_joke_test";
    rememberBuddyJoke(id, "I'm reading a book on anti-gravity. It's impossible to put down.");
    expect(recentBuddyJokes(id).length).toBe(1);
    const next = composeJokeNudge({
      persona: persona({ buddyId: id }),
      avoidTexts: recentBuddyJokes(id),
    });
    expect(next.text.toLowerCase()).not.toMatch(/anti-gravity/);
  });
});
