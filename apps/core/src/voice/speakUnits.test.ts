import { describe, expect, it } from "vitest";
import { expandUnitsForSpeech } from "./speakUnits.js";

describe("expandUnitsForSpeech", () => {
  it("expands EN distance and temperature", () => {
    expect(expandUnitsForSpeech("About 300km away.", "en")).toBe("About 300 kilometers away.");
    expect(expandUnitsForSpeech("It's 200mi.", "en")).toBe("It's 200 miles.");
    expect(expandUnitsForSpeech("Now 13C outside.", "en")).toBe("Now 13 degrees Celsius outside.");
    expect(expandUnitsForSpeech("Feels like 13°C.", "en")).toBe("Feels like 13 degrees Celsius.");
    expect(expandUnitsForSpeech("Wind 8 km/h.", "en")).toBe("Wind 8 kilometers per hour.");
    expect(expandUnitsForSpeech("1km left.", "en")).toBe("1 kilometer left.");
  });

  it("expands PL units", () => {
    expect(expandUnitsForSpeech("Około 300km.", "pl")).toBe("Około 300 kilometrów.");
    expect(expandUnitsForSpeech("2km dalej.", "pl")).toBe("2 kilometry dalej.");
    expect(expandUnitsForSpeech("Jest 13C.", "pl")).toBe("Jest 13 stopni Celsjusza.");
  });

  it("expands HI units", () => {
    expect(expandUnitsForSpeech("लगभग 200mi।", "hi")).toBe("लगभग 200 मील।");
  });
});

