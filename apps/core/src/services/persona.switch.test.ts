import { describe, expect, it } from "vitest";
import { characterId } from "./characters.js";

describe("per-character conversations", () => {
  it("catalog ids differ by animal and language", () => {
    expect(characterId("panda", "en-US", "female")).toBe("panda_en_us_female");
    expect(characterId("fox", "en-GB", "male")).toBe("fox_en_gb_male");
    expect(characterId("panda", "en-US", "female")).not.toBe(
      characterId("panda", "en-GB", "female"),
    );
  });
});
