import {
  isCanadianEnglish,
  isCanadianFrench,
  isEnglish,
  isFrench,
  isHindi,
  isMexicanSpanish,
  isPolish,
  normalizeSpeakingLanguage,
  type SpeakingLanguage,
} from "@yapbuddy/protocol";

export type { SpeakingLanguage };

export function speakLang(raw: string | undefined | null): SpeakingLanguage {
  return normalizeSpeakingLanguage(raw);
}

type CompactLangMap<T> = {
  en: T;
  pl: T;
  fr: T;
  es?: T;
  hi?: T;
};

/**
 * Pick a string from a lang map.
 * EN variants → `en`; FR/fr-CA → `fr`; es-MX → `es`??`en`;
 * hi → own key then `en`.
 */
export function pickSpeak<T>(
  lang: SpeakingLanguage | string,
  map: CompactLangMap<T> | Record<SpeakingLanguage, T>,
): T {
  const s = speakLang(lang);
  if ("en-GB" in map) {
    return (map as Record<SpeakingLanguage, T>)[s];
  }
  const m = map as CompactLangMap<T>;
  if (isPolish(s)) return m.pl;
  if (isFrench(s)) return m.fr;
  if (isMexicanSpanish(s)) return m.es ?? m.en;
  if (isHindi(s)) return m.hi ?? m.en;
  return m.en;
}

export function speakDialectNote(lang: SpeakingLanguage): string {
  if (lang === "en-GB") return "Use British English spelling and phrasing.";
  if (lang === "en-US") return "Use American English spelling and phrasing.";
  if (lang === "en-CA") {
    return [
      "Speak Canadian English: mostly Canadian/British spelling (colour, centre, favour) with North American vocabulary",
      "(truck, elevator, soccer). Soft 'eh' only when it lands naturally — never every sentence.",
    ].join(" ");
  }
  if (lang === "es-MX") {
    return "Speak Mexican Spanish (español mexicano): tú forms, Mexican vocabulary when natural.";
  }
  if (lang === "fr-CA") {
    return [
      "Parle en français canadien (québécois standard poli, pas du joual forcé) :",
      "vocabulaire CA quand c'est naturel (char, magasinage, déjeuner = breakfast, fin de semaine),",
      "tutoiement. Évite le français de France quand un équivalent québécois est courant.",
    ].join(" ");
  }
  if (lang === "hi") {
    return "Speak natural Hindi (हिन्दी). Everyday conversational Hindi; light Hinglish only if the user mixes English.";
  }
  return "";
}

export {
  isCanadianEnglish,
  isCanadianFrench,
  isEnglish,
  isFrench,
  isHindi,
  isMexicanSpanish,
  isPolish,
  normalizeSpeakingLanguage,
};