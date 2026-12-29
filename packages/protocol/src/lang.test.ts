import { describe, expect, it } from "vitest";
import {
  catalogLangSlug,
  deepgramLanguage,
  isCanadianEnglish,
  isCanadianFrench,
  isEnglish,
  isFrench,
  isHindi,
  normalizeSpeakingLanguage,
  uiLocaleFromSpeaking,
} from "./lang.js";

describe("normalizeSpeakingLanguage", () => {
  it("maps legacy en to en-GB", () => {
    expect(normalizeSpeakingLanguage("en")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("en_US")).toBe("en-US");
    expect(normalizeSpeakingLanguage("fr-FR")).toBe("fr");
  });

  it("maps Spanish variants to es-MX", () => {
    expect(normalizeSpeakingLanguage("es")).toBe("es-MX");
    expect(normalizeSpeakingLanguage("es-MX")).toBe("es-MX");
    expect(normalizeSpeakingLanguage("es_419")).toBe("es-MX");
  });

  it("maps Canadian English and French", () => {
    expect(normalizeSpeakingLanguage("en-CA")).toBe("en-CA");
    expect(normalizeSpeakingLanguage("en_ca")).toBe("en-CA");
    expect(normalizeSpeakingLanguage("fr-CA")).toBe("fr-CA");
    expect(normalizeSpeakingLanguage("fr_ca")).toBe("fr-CA");
  });

  it("maps Hindi; retired ja/zh to en-GB", () => {
    expect(normalizeSpeakingLanguage("ja")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("ja-JP")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("zh")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("zh-CN")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("zh-Hans")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("zh-TW")).toBe("en-GB");
    expect(normalizeSpeakingLanguage("hi")).toBe("hi");
    expect(normalizeSpeakingLanguage("hi-IN")).toBe("hi");
  });
});

describe("uiLocaleFromSpeaking", () => {
  it("collapses English variants to en UI", () => {
    expect(uiLocaleFromSpeaking("en-GB")).toBe("en");
    expect(uiLocaleFromSpeaking("en-US")).toBe("en");
    expect(uiLocaleFromSpeaking("en-CA")).toBe("en");
    expect(uiLocaleFromSpeaking("pl")).toBe("pl");
    expect(uiLocaleFromSpeaking("fr")).toBe("fr");
    expect(uiLocaleFromSpeaking("fr-CA")).toBe("fr");
    expect(uiLocaleFromSpeaking("es-MX")).toBe("es");
    expect(uiLocaleFromSpeaking("hi")).toBe("hi");
    expect(uiLocaleFromSpeaking("ja")).toBe("en");
    expect(uiLocaleFromSpeaking("zh-CN")).toBe("en");
  });
});

describe("catalogLangSlug", () => {
  it("uses underscores for ids", () => {
    expect(catalogLangSlug("en-GB")).toBe("en_gb");
    expect(catalogLangSlug("en-US")).toBe("en_us");
    expect(catalogLangSlug("en-CA")).toBe("en_ca");
    expect(catalogLangSlug("fr-CA")).toBe("fr_ca");
    expect(catalogLangSlug("es-MX")).toBe("es_mx");
    expect(catalogLangSlug("ja")).toBe("en_gb");
    expect(catalogLangSlug("zh-CN")).toBe("en_gb");
    expect(catalogLangSlug("hi")).toBe("hi");
  });
});

describe("deepgramLanguage", () => {
  it("maps locales for Nova-3", () => {
    expect(deepgramLanguage("es-MX")).toBe("es-419");
    expect(deepgramLanguage("en-CA")).toBe("en");
    expect(deepgramLanguage("fr-CA")).toBe("fr-CA");
    expect(deepgramLanguage("pl")).toBe("pl");
    expect(deepgramLanguage("ja")).toBe("en-GB");
    expect(deepgramLanguage("zh-CN")).toBe("en-GB");
    expect(deepgramLanguage("hi")).toBe("hi");
  });
});

describe("language helpers", () => {
  it("groups English and French dialects", () => {
    expect(isEnglish("en-CA")).toBe(true);
    expect(isCanadianEnglish("en-CA")).toBe(true);
    expect(isFrench("fr-CA")).toBe(true);
    expect(isCanadianFrench("fr-CA")).toBe(true);
    expect(isFrench("fr")).toBe(true);
    expect(isCanadianFrench("fr")).toBe(false);
  });

  it("detects Hindi", () => {
    expect(isHindi("hi")).toBe(true);
  });
});
