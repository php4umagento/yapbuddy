import { z } from "zod";

/** Buddy speaking language (STT / LLM / TTS dialect). */
export const SPEAKING_LANGS = [
  "en-GB",
  "en-US",
  "en-CA",
  "pl",
  "fr",
  "fr-CA",
  "es-MX",
  "hi",
] as const;
export type SpeakingLanguage = (typeof SPEAKING_LANGS)[number];
export const speakingLangSchema = z.enum(SPEAKING_LANGS);

/** Web UI chrome locale (maps from speaking language). */
export const UI_LOCALES = ["en", "pl", "fr", "es", "hi"] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const uiLocaleSchema = z.enum(UI_LOCALES);

/**
 * Normalize stored / wire values. Legacy `en` → `en-GB` (British voices were the default).
 * Retired ja / zh-* map to en-GB.
 */
export function normalizeSpeakingLanguage(raw: string | undefined | null): SpeakingLanguage {
  const lower = (raw ?? "en-GB").trim().toLowerCase().replace(/_/g, "-");
  if (lower === "en-ca") return "en-CA";
  if (lower === "en" || lower === "en-gb") return "en-GB";
  if (lower === "en-us") return "en-US";
  if (lower === "pl" || lower === "pl-pl") return "pl";
  if (lower === "fr-ca") return "fr-CA";
  if (lower === "fr" || lower === "fr-fr") return "fr";
  if (lower === "es" || lower === "es-mx" || lower === "es-419" || lower.startsWith("es-")) {
    return "es-MX";
  }
  // Retired CJK speaking tracks → British English catalog.
  if (lower === "ja" || lower === "ja-jp" || lower.startsWith("ja-")) return "en-GB";
  if (lower === "zh" || lower.startsWith("zh-") || lower === "cmn" || lower.startsWith("cmn-")) {
    return "en-GB";
  }
  if (lower === "hi" || lower === "hi-in" || lower.startsWith("hi-")) return "hi";
  if ((SPEAKING_LANGS as readonly string[]).includes(raw ?? "")) {
    return raw as SpeakingLanguage;
  }
  return "en-GB";
}

export function uiLocaleFromSpeaking(lang: SpeakingLanguage | string): UiLocale {
  const s = normalizeSpeakingLanguage(lang);
  if (s === "pl") return "pl";
  if (s === "fr" || s === "fr-CA") return "fr";
  if (s === "es-MX") return "es";
  if (s === "hi") return "hi";
  // English variants → English chrome.
  return "en";
}

/** Deepgram Nova-3 language query value. */
export function deepgramLanguage(lang: SpeakingLanguage | string): string {
  const s = normalizeSpeakingLanguage(lang);
  if (s === "es-MX") return "es-419";
  // Nova-3: no dedicated en-CA; multi-accent `en` fits Canadian English better than en-US alone.
  if (s === "en-CA") return "en";
  if (s === "fr-CA") return "fr-CA";
  return s;
}

/** Character catalog id slug */
export function catalogLangSlug(lang: SpeakingLanguage | string): string {
  const s = normalizeSpeakingLanguage(lang);
  if (s === "en-GB") return "en_gb";
  if (s === "en-US") return "en_us";
  if (s === "en-CA") return "en_ca";
  if (s === "fr-CA") return "fr_ca";
  if (s === "es-MX") return "es_mx";
  return s;
}

export function isEnglish(lang: SpeakingLanguage | string): boolean {
  const s = normalizeSpeakingLanguage(lang);
  return s === "en-GB" || s === "en-US" || s === "en-CA";
}

export function isPolish(lang: SpeakingLanguage | string): boolean {
  return normalizeSpeakingLanguage(lang) === "pl";
}

/** France or Canadian French — shared spoken string pools via pickSpeak `fr`. */
export function isFrench(lang: SpeakingLanguage | string): boolean {
  const s = normalizeSpeakingLanguage(lang);
  return s === "fr" || s === "fr-CA";
}

export function isMexicanSpanish(lang: SpeakingLanguage | string): boolean {
  return normalizeSpeakingLanguage(lang) === "es-MX";
}

export function isCanadianEnglish(lang: SpeakingLanguage | string): boolean {
  return normalizeSpeakingLanguage(lang) === "en-CA";
}

export function isCanadianFrench(lang: SpeakingLanguage | string): boolean {
  return normalizeSpeakingLanguage(lang) === "fr-CA";
}

export function isHindi(lang: SpeakingLanguage | string): boolean {
  return normalizeSpeakingLanguage(lang) === "hi";
}

/** Intl locale for dates / clocks. */
export function intlLocale(lang: SpeakingLanguage | string): string {
  switch (normalizeSpeakingLanguage(lang)) {
    case "en-GB":
      return "en-GB";
    case "en-US":
      return "en-US";
    case "en-CA":
      return "en-CA";
    case "pl":
      return "pl-PL";
    case "fr":
      return "fr-FR";
    case "fr-CA":
      return "fr-CA";
    case "es-MX":
      return "es-MX";
    case "hi":
      return "hi-IN";
  }
}

/**
 * Zod preprocess so old clients sending `en` / `pl` still parse.
 * Session hello `locale` accepts UI locales + speaking langs.
 */
export const speakingLangField = z.preprocess(
  (v) => (typeof v === "string" ? normalizeSpeakingLanguage(v) : v),
  speakingLangSchema,
);

export const uiOrSpeakingLocaleField = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const lower = v.trim().toLowerCase().replace(/_/g, "-");
  if (lower === "pl" || lower.startsWith("pl-")) return "pl";
  if (lower === "fr" || lower.startsWith("fr-")) return "fr";
  if (lower === "en" || lower.startsWith("en")) return "en";
  if (lower === "es" || lower.startsWith("es-")) return "en";
  if (lower === "ja" || lower.startsWith("ja-")) return "en";
  if (lower === "zh" || lower.startsWith("zh-")) return "en";
  if (lower === "hi" || lower.startsWith("hi-")) return "en";
  return uiLocaleFromSpeaking(normalizeSpeakingLanguage(v));
}, uiLocaleSchema);
