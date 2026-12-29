import { afterEach, describe, expect, it, vi } from "vitest";
import type { Persona } from "@yapbuddy/protocol";
import * as webSearch from "../plugins/webSearch.js";
import { buildDailyBrief } from "./dailyBrief.js";

const persona = (over: Partial<Persona> = {}): Persona => ({
  buddyId: "b1",
  displayName: "Panda",
  animal: "panda",
  gender: "female",
  tone: "funny",
  speakingLanguage: "en",
  voiceProviderVoiceId: "v",
  proactivePerDay: 2,
  webSearchEnabled: true,
  brainMode: "buddy",
  quietHours: { start: "21:00", end: "07:00", tz: "Europe/London" },
  homeCity: "",
  ...over,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildDailyBrief", () => {
  it("falls back to check-in when no city and no serper", async () => {
    const { kind, text } = await buildDailyBrief({ persona: persona() });
    expect(kind).toBe("checkin");
    expect(text.length).toBeGreaterThan(5);
  });

  it("personalizes check-in with memory name", async () => {
    const { kind, text } = await buildDailyBrief({
      persona: persona({ tone: "kind" }),
      memoryBrief: "name: Alex · lives: London",
    });
    expect(kind).toBe("checkin");
    expect(text).toMatch(/Alex/);
  });

  it("builds a weather line when Open-Meteo responds", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("geocoding")) {
        return new Response(
          JSON.stringify({
            results: [{ name: "London", country: "United Kingdom", latitude: 51.5, longitude: -0.1 }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 11, weather_code: 0, wind_speed_10m: 5 },
          daily: {
            weather_code: [0, 3, 61],
            temperature_2m_max: [14, 12, 10],
            temperature_2m_min: [8, 7, 5],
            precipitation_probability_max: [10, 40, 70],
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const { kind, text } = await buildDailyBrief({
      persona: persona({ homeCity: "London" }),
      fetchImpl,
    });
    expect(kind).toBe("weather");
    expect(text.toLowerCase()).toMatch(/london|clear|11/);
  });

  it("prefixes weather with memory name", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("geocoding")) {
        return new Response(
          JSON.stringify({
            results: [{ name: "London", country: "United Kingdom", latitude: 51.5, longitude: -0.1 }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 11, weather_code: 0, wind_speed_10m: 5 },
          daily: {
            weather_code: [0, 3, 61],
            temperature_2m_max: [14, 12, 10],
            temperature_2m_min: [8, 7, 5],
            precipitation_probability_max: [10, 40, 70],
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const { text } = await buildDailyBrief({
      persona: persona({ homeCity: "London" }),
      memoryBrief: "name: Alex",
      fetchImpl,
    });
    expect(text).toMatch(/^Hey Alex/);
  });

  it("speaks cleaned news without Quick news bulletin", async () => {
    vi.spyOn(webSearch, "serperNews").mockResolvedValue([
      {
        title: "City council approves new bridge plan | CNN",
        link: "https://example.com/a",
        snippet: "Officials voted 7-2.",
      },
    ]);
    const { kind, text } = await buildDailyBrief({
      persona: persona({ tone: "funny", speakingLanguage: "en-GB" }),
      serperApiKey: "test-key",
    });
    expect(kind).toBe("news");
    expect(text).toMatch(/In the news:/i);
    expect(text).not.toMatch(/Quick news/i);
    expect(text).toMatch(/City council approves new bridge plan/);
    expect(text).not.toMatch(/\| CNN/);
  });

  it("uses caveman framing for news", async () => {
    vi.spyOn(webSearch, "serperNews").mockResolvedValue([
      {
        title: "Volcano wakes up in Iceland",
        link: "https://example.com/b",
        snippet: "Ash cloud.",
      },
    ]);
    const { text } = await buildDailyBrief({
      persona: persona({ animal: "caveman", tone: "rude", speakingLanguage: "en-US" }),
      serperApiKey: "test-key",
    });
    expect(text).toMatch(/^Big news\./);
  });
});
