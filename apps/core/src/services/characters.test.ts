import { describe, expect, it } from "vitest";
import {
  CHARACTER_CATALOG,
  characterId,
  defaultCharacterId,
  getCharacter,
  resolveCatalogId,
  VOICES,
  voiceExtraGainDb,
} from "./characters.js";

const ANIMALS = ["cat", "dog", "fox", "panda", "caveman"] as const;
const LANG_SLUGS = ["en_gb", "en_us", "en_ca", "pl", "fr", "fr_ca", "es_mx", "hi"] as const;
const GENDERS = ["female", "male"] as const;

describe("characters catalog", () => {
  it("has catalog animals for all speaking langs and both genders", () => {
    const ids = Object.keys(CHARACTER_CATALOG).sort();
    const expected = ANIMALS.flatMap((animal) =>
      LANG_SLUGS.flatMap((lang) => GENDERS.map((gender) => `${animal}_${lang}_${gender}`)),
    ).sort();
    expect(ids).toEqual(expected);
    expect(ids).toHaveLength(80);
  });

  it("resolves legacy aliases including retired ja/zh", () => {
    expect(resolveCatalogId("cat")).toBe("cat_en_gb_male");
    expect(resolveCatalogId("cat_female")).toBe("cat_en_gb_female");
    expect(resolveCatalogId("fox")).toBe("fox_pl_female");
    expect(resolveCatalogId("fox_male")).toBe("fox_pl_male");
    expect(resolveCatalogId("cat_en_male")).toBe("cat_en_gb_male");
    expect(resolveCatalogId("cat_ja_female")).toBe("cat_en_gb_female");
    expect(resolveCatalogId("fox_zh_cn_male")).toBe("fox_en_gb_male");
    expect(getCharacter("fox").speakingLanguage).toBe("pl");
    expect(getCharacter("fox_en_male").speakingLanguage).toBe("en-GB");
    expect(getCharacter("cat_pl_female").animal).toBe("cat");
    expect(getCharacter("fox_es_mx_male").speakingLanguage).toBe("es-MX");
    expect(getCharacter("fox_es_mx_male").displayName).toBe("Zorro");
    expect(getCharacter("cat_ja_male").id).toBe("cat_en_gb_male");
  });

  it("builds canonical ids", () => {
    expect(characterId("fox", "en-GB", "female")).toBe("fox_en_gb_female");
    expect(characterId("fox", "en-US", "male")).toBe("fox_en_us_male");
    expect(characterId("panda", "fr", "female")).toBe("panda_fr_female");
    expect(characterId("cat", "es-MX", "male")).toBe("cat_es_mx_male");
    expect(characterId("fox", "en-CA", "female")).toBe("fox_en_ca_female");
    expect(characterId("caveman", "fr-CA", "male")).toBe("caveman_fr_ca_male");
    expect(characterId("panda", "hi", "female")).toBe("panda_hi_female");
  });

  it("defaults to cat_en_gb_male when unset", () => {
    const prev = process.env.DEFAULT_CHARACTER_ID;
    delete process.env.DEFAULT_CHARACTER_ID;
    expect(defaultCharacterId()).toBe("cat_en_gb_male");
    if (prev != null) process.env.DEFAULT_CHARACTER_ID = prev;
  });

  it("boosts Callum (US/CA male dog) for Stick loudness", () => {
    expect(voiceExtraGainDb(VOICES.enUsMale)).toBe(3);
    expect(voiceExtraGainDb(VOICES.enGbMale)).toBe(0);
  });
});
