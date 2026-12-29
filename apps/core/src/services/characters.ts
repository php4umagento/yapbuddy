import {
  catalogLangSlug,
  normalizeSpeakingLanguage,
  type Persona,
  type SpeakingLanguage,
} from "@yapbuddy/protocol";

/**
 * ElevenLabs voice ids by language + gender (shared across animals).
 * EN-GB: Bloodgrin / Eliza (ear-picked). Others: interim multilingual keepers — re-ear-pick later.
 */
export const VOICES = {
  plFemale: "03vEurziQfq3V8WZhQvn",
  plMale: "OTMqA7lryJHXgAnPIQYt",
  /** Eliza Nightshade — British EN */
  enGbFemale: "bICR68fw9p7rUiAEAgn6",
  /** Bloodgrin VF — British EN */
  enGbMale: "KTAbPR4QFlhaTpde6md8",
  /**
   * Callum — Husky Trickster (American). Ear-picked over Feagol (too slow/quiet on Stick).
   * Still softer than Bloodgrin on the cavity speaker — see VOICE_EXTRA_GAIN_DB.
   */
  enUsMale: "N2lVS1w4EtoT3dr4eOWO",
  /** Kristen — Cold Evil Queen (American) */
  enUsFemale: "Qbw4VpyUrHEG7NigKzty",
  /**
   * FR / FR-CA / es-MX / HI: no solid native “villain” hits in ElevenLabs
   * public library (searched villain/evil/sinister + locale). Interim = multilingual
   * creature/villain keepers; re-ear-pick when native dark voices appear.
   */
  /** Mad Scientist — For All Languages (kept; preview OK) */
  frMale: "DUnzBkwtjRWXPr6wRbmL",
  /** Brittney — Wicked female villain (EN-tagged; multilingual TTS) */
  frFemale: "esy0r39YPLQjOczyOib8",
  esMxMale: "DUnzBkwtjRWXPr6wRbmL",
  esMxFemale: "esy0r39YPLQjOczyOib8",
  /** Canadian EN: share US voices */
  enCaMale: "N2lVS1w4EtoT3dr4eOWO",
  enCaFemale: "Qbw4VpyUrHEG7NigKzty",
  frCaMale: "DUnzBkwtjRWXPr6wRbmL",
  frCaFemale: "esy0r39YPLQjOczyOib8",
  hiMale: "DUnzBkwtjRWXPr6wRbmL",
  hiFemale: "esy0r39YPLQjOczyOib8",
  /** Legacy aliases */
  enFemale: "bICR68fw9p7rUiAEAgn6",
  enMale: "KTAbPR4QFlhaTpde6md8",
} as const;

/**
 * Extra PCM gain (dB) before Stick cavity EQ for voices that still play soft
 * after the global Stick +8 dB. Callum (US/CA male) stays a bit behind Bloodgrin.
 */
export const VOICE_EXTRA_GAIN_DB: Readonly<Record<string, number>> = {
  [VOICES.enUsMale]: 3,
};

export function voiceExtraGainDb(voiceId: string | undefined): number {
  if (!voiceId) return 0;
  return VOICE_EXTRA_GAIN_DB[voiceId] ?? 0;
}

export const VOICE_LIBRARY_KEEPERS = [
  { id: "OTMqA7lryJHXgAnPIQYt", name: "Crazy Eddie", note: "Active plMale" },
  { id: "bEUyorX06jkv9l51DuwR", name: "Maskito", note: "Cheerful cartoon / esMx interim" },
  { id: "JSV4pJFuHRMCWZTxkpoQ", name: "Snorre", note: "Nervous & eccentric" },
  { id: "qhH5VOAvpCwvNpmn2srO", name: "Feagol Dollum", note: "Retired enUsMale — slow/quiet on Stick" },
  { id: "Qbw4VpyUrHEG7NigKzty", name: "Kristen (Cold Evil Queen)", note: "enUsFemale / enCaFemale — American villain" },
  { id: "esy0r39YPLQjOczyOib8", name: "Brittney (Wicked Villain)", note: "FR/ES/HI/fr-CA female interim villain" },
  { id: "DUnzBkwtjRWXPr6wRbmL", name: "Mad Scientist (All Languages)", note: "FR/ES/HI/fr-CA male (preview OK)" },
  { id: "5PWbsfogbLtky5sxqtBz", name: "Kayla (Evil Witch)", note: "US female villain alt" },
  { id: "N2lVS1w4EtoT3dr4eOWO", name: "Callum (Husky Trickster)", note: "Active enUsMale / enCaMale" },
  { id: "j9qIyycr9PcZ7d4yj21f", name: "Grimble", note: "Previous FR male interim (creature)" },
  { id: "KTAbPR4QFlhaTpde6md8", name: "Bloodgrin VF", note: "Active enGbMale (British demonic villain)" },
  { id: "bICR68fw9p7rUiAEAgn6", name: "Eliza Nightshade", note: "Active enGbFemale" },
  { id: "kVBPcEMsUF1nsAO1oNWw", name: "Andy", note: "British raspy male" },
  { id: "Ky9j3wxFbp3dSAdrkOEv", name: "Bex (British)", note: "Retired from US — British animation" },
  {
    id: "si0svtk05vPEuvwAW93c",
    name: "Blondie",
    note: "Previous FR/ES female interim (British intense)",
  },
  { id: "03vEurziQfq3V8WZhQvn", name: "Aerisita", note: "Active plFemale" },
  { id: "OTMqA7lryJHXgAnPIQYt", name: "Crazy Eddie", note: "Active plMale" },
] as const;

type Lang = SpeakingLanguage;
type Gender = "female" | "male";
type Animal = Extract<Persona["animal"], "cat" | "dog" | "fox" | "panda" | "caveman">;

export type CharacterDef = {
  id: string;
  displayName: string;
  animal: Persona["animal"];
  gender: Gender;
  tone: Persona["tone"];
  speakingLanguage: Lang;
  voiceProviderVoiceId: string;
};

const NAMES: Record<Animal, Record<Lang, string>> = {
  cat: {
    "en-GB": "Buddy",
    "en-US": "Buddy",
    "en-CA": "Buddy",
    pl: "Buddy",
    fr: "Buddy",
    "fr-CA": "Buddy",
    "es-MX": "Buddy",
    hi: "बडी",
  },
  fox: {
    "en-GB": "Fox",
    "en-US": "Fox",
    "en-CA": "Fox",
    pl: "Lisek",
    fr: "Renard",
    "fr-CA": "Renard",
    "es-MX": "Zorro",
    hi: "लोमड़ी",
  },
  caveman: {
    "en-GB": "Ug",
    "en-US": "Ug",
    "en-CA": "Ug",
    pl: "Ug",
    fr: "Ug",
    "fr-CA": "Ug",
    "es-MX": "Ug",
    hi: "उग",
  },
  dog: {
    "en-GB": "Dog",
    "en-US": "Dog",
    "en-CA": "Dog",
    pl: "Pies",
    fr: "Chien",
    "fr-CA": "Chien",
    "es-MX": "Perro",
    hi: "कुत्ता",
  },
  panda: {
    "en-GB": "Panda",
    "en-US": "Panda",
    "en-CA": "Panda",
    pl: "Panda",
    fr: "Panda",
    "fr-CA": "Panda",
    "es-MX": "Panda",
    hi: "पांडा",
  },
};

function voiceId(lang: Lang, gender: Gender): string {
  switch (lang) {
    case "pl":
      return gender === "female" ? VOICES.plFemale : VOICES.plMale;
    case "en-US":
      return gender === "female" ? VOICES.enUsFemale : VOICES.enUsMale;
    case "en-CA":
      return gender === "female" ? VOICES.enCaFemale : VOICES.enCaMale;
    case "fr":
      return gender === "female" ? VOICES.frFemale : VOICES.frMale;
    case "fr-CA":
      return gender === "female" ? VOICES.frCaFemale : VOICES.frCaMale;
    case "es-MX":
      return gender === "female" ? VOICES.esMxFemale : VOICES.esMxMale;
    case "hi":
      return gender === "female" ? VOICES.hiFemale : VOICES.hiMale;
    case "en-GB":
    default:
      return gender === "female" ? VOICES.enGbFemale : VOICES.enGbMale;
  }
}

/** Canonical id: `{animal}_{lang_slug}_{gender}` */
export function characterId(animal: Animal, lang: Lang, gender: Gender): string {
  return `${animal}_${catalogLangSlug(lang)}_${gender}`;
}

function make(animal: Animal, lang: Lang, gender: Gender): CharacterDef {
  return {
    id: characterId(animal, lang, gender),
    displayName: NAMES[animal][lang],
    animal,
    gender,
    // Caveman defaults rude — rough and dumb is the whole joke.
    tone: animal === "caveman" ? "rude" : "funny",
    speakingLanguage: lang,
    voiceProviderVoiceId: voiceId(lang, gender),
  };
}

/** Catalog animals (voice-switchable). frog/robot exist on the wire but not here. */
export const CATALOG_ANIMALS: Animal[] = ["cat", "dog", "fox", "panda", "caveman"];
const ANIMALS: Animal[] = CATALOG_ANIMALS;
const LANGS: Lang[] = [
  "en-GB",
  "en-US",
  "en-CA",
  "pl",
  "fr",
  "fr-CA",
  "es-MX",
  "hi",
];
const GENDERS: Gender[] = ["male", "female"];

export const CHARACTER_CATALOG: Record<string, CharacterDef> = Object.fromEntries(
  ANIMALS.flatMap((animal) =>
    LANGS.flatMap((lang) =>
      GENDERS.map((gender) => {
        const c = make(animal, lang, gender);
        return [c.id, c] as const;
      }),
    ),
  ),
);

/** Old ids → canonical (en → en_gb; retired ja/zh_cn → en_gb). */
const LEGACY_ALIASES: Record<string, string> = {
  cat: "cat_en_gb_male",
  cat_female: "cat_en_gb_female",
  fox: "fox_pl_female",
  fox_male: "fox_pl_male",
  cat_en_male: "cat_en_gb_male",
  cat_en_female: "cat_en_gb_female",
  fox_en_male: "fox_en_gb_male",
  fox_en_female: "fox_en_gb_female",
};

for (const animal of ANIMALS) {
  for (const gender of GENDERS) {
    LEGACY_ALIASES[`${animal}_ja_${gender}`] = `${animal}_en_gb_${gender}`;
    LEGACY_ALIASES[`${animal}_zh_cn_${gender}`] = `${animal}_en_gb_${gender}`;
  }
}

export function resolveCatalogId(id: string): string {
  return LEGACY_ALIASES[id] ?? id;
}

export function defaultCharacterId(configuredId = "cat_en_gb_male"): string {
  const id = resolveCatalogId(configuredId || "cat_en_gb_male");
  if (CHARACTER_CATALOG[id]) return id;
  const legacy = resolveCatalogId(configuredId);
  return CHARACTER_CATALOG[legacy] ? legacy : "cat_en_gb_male";
}

export function getCharacter(id: string): CharacterDef {
  const resolved = resolveCatalogId(id);
  const c = CHARACTER_CATALOG[resolved];
  if (!c) throw new Error(`unknown_character:${id}`);
  return c;
}

export function characterFields(c: CharacterDef) {
  return {
    characterId: c.id,
    displayName: c.displayName,
    animal: c.animal,
    gender: c.gender,
    tone: c.tone,
    speakingLanguage: c.speakingLanguage,
    voiceProviderVoiceId: c.voiceProviderVoiceId,
  };
}

export function resolveCharacterId(buddy: {
  animal: string;
  speakingLanguage?: string;
  voiceProviderVoiceId: string;
  gender?: string;
}): string | null {
  const wantLang = buddy.speakingLanguage
    ? normalizeSpeakingLanguage(buddy.speakingLanguage)
    : undefined;
  const hit = Object.values(CHARACTER_CATALOG).find(
    (c) =>
      c.animal === buddy.animal &&
      c.voiceProviderVoiceId === buddy.voiceProviderVoiceId &&
      (!wantLang || c.speakingLanguage === wantLang) &&
      (!buddy.gender || c.gender === buddy.gender),
  );
  return hit?.id ?? null;
}
