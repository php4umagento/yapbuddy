import {
  normalizeSpeakingLanguage,
  type Persona,
  type SpeakingLanguage,
} from "@yapbuddy/protocol";
import type { LlmToolDef } from "../voice/types.js";
import { CATALOG_ANIMALS, characterId, getCharacter } from "./characters.js";

export type CatalogAnimal = (typeof CATALOG_ANIMALS)[number];

export type BuddySwitchPatch = {
  animal?: CatalogAnimal;
  gender?: Persona["gender"];
  tone?: Persona["tone"];
};

export type BuddySwitchPlan = {
  changed: boolean;
  characterChanged: boolean;
  characterId: string;
  speakingLanguage: SpeakingLanguage;
  /** Tone to apply after character resolve (omitted when unchanged). */
  tone?: Persona["tone"];
  animal: CatalogAnimal;
  gender: Persona["gender"];
};

const CATALOG_SET = new Set<string>(CATALOG_ANIMALS);
const GENDER_SET = new Set(["male", "female"]);
const TONE_SET = new Set(["rude", "funny", "kind", "sarcastic", "grumpy"]);

function asCatalogAnimal(raw: unknown): CatalogAnimal | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return CATALOG_SET.has(v) ? (v as CatalogAnimal) : undefined;
}

function asGender(raw: unknown): Persona["gender"] | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return GENDER_SET.has(v) ? (v as Persona["gender"]) : undefined;
}

function asTone(raw: unknown): Persona["tone"] | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return TONE_SET.has(v) ? (v as Persona["tone"]) : undefined;
}

/** Parse loose LLM tool args into a typed patch (invalid fields dropped). */
export function parseBuddySwitchArgs(args: Record<string, unknown>): BuddySwitchPatch {
  const patch: BuddySwitchPatch = {};
  const animal = asCatalogAnimal(args.animal);
  const gender = asGender(args.gender);
  const tone = asTone(args.tone);
  if (animal) patch.animal = animal;
  if (gender) patch.gender = gender;
  if (tone) patch.tone = tone;
  return patch;
}

/**
 * Plan an animal / gender / tone switch. Speaking language is always frozen
 * to the current persona's language.
 */
export function resolveBuddySwitch(
  current: Pick<Persona, "animal" | "gender" | "tone" | "speakingLanguage">,
  patch: BuddySwitchPatch,
): BuddySwitchPlan {
  const speakingLanguage = normalizeSpeakingLanguage(current.speakingLanguage);
  const curAnimal = asCatalogAnimal(current.animal) ?? "cat";
  const animal = patch.animal ?? curAnimal;
  const gender = patch.gender ?? current.gender;
  const toneWanted = patch.tone ?? current.tone;
  const id = characterId(animal, speakingLanguage, gender);
  // Ensure the id is in the catalog (throws if somehow invalid).
  getCharacter(id);
  const characterChanged = animal !== curAnimal || gender !== current.gender;
  const toneChanged = toneWanted !== current.tone;
  return {
    changed: characterChanged || toneChanged,
    characterChanged,
    characterId: id,
    speakingLanguage,
    tone: toneChanged ? toneWanted : undefined,
    animal,
    gender,
  };
}

export const SWITCH_BUDDY_TOOL: LlmToolDef = {
  name: "switch_buddy",
  description:
    "Switch the active Stick buddy when the user clearly asks to change animal, gender, and/or tone. " +
    "Magic phrases: 'switch animal to fox', 'switch gender' (flip), 'switch tone to rude', 'be a male fox'. " +
    "Omit fields that stay the same. Never change language. Do not call for mere deflection like 'ask the fox'.",
  parameters: {
    type: "object",
    properties: {
      animal: { type: "string", enum: [...CATALOG_ANIMALS] },
      gender: { type: "string", enum: ["male", "female"] },
      tone: { type: "string", enum: ["rude", "funny", "kind", "sarcastic", "grumpy"] },
    },
  },
};

const ANIMAL_RE = /\b(cat|dog|fox|panda|caveman|ug)\b/i;
const TONE_RE = /\b(rude|funny|kind|sarcastic|grumpy)\b/i;

/**
 * Deterministic patch from clear switch phrases — skips flaky LLM tool calls.
 * "switch gender" alone flips; animal/tone need a named target.
 */
export function inferBuddySwitchPatch(
  transcript: string,
  current: Pick<Persona, "animal" | "gender" | "tone">,
): BuddySwitchPatch | null {
  const t = fixBuddySwitchTranscript(transcript).toLowerCase().replace(/\s+/g, " ").trim();
  if (!needsBuddySwitch(t)) return null;

  const patch: BuddySwitchPatch = {};

  const animalHit = t.match(ANIMAL_RE)?.[1]?.toLowerCase();
  if (animalHit === "ug") patch.animal = "caveman";
  else if (animalHit && CATALOG_SET.has(animalHit)) patch.animal = animalHit as CatalogAnimal;

  if (/\b(female|girl|woman|lady)\b/i.test(t)) patch.gender = "female";
  else if (/\b(male|boy|man|guy)\b/i.test(t)) patch.gender = "male";
  else if (
    /\b(switch|change|swap)\s+gender\b/i.test(t) ||
    /zmień\s+płe[cć]/i.test(t) ||
    /\b(przełącz|zmień)\s+płe[cć]/i.test(t)
  ) {
    patch.gender = current.gender === "female" ? "male" : "female";
  }

  const toneHit = t.match(TONE_RE)?.[1]?.toLowerCase();
  if (toneHit && TONE_SET.has(toneHit)) patch.tone = toneHit as Persona["tone"];

  if (!patch.animal && !patch.gender && !patch.tone) return null;
  return patch;
}

/**
 * STT often hears "male fox" as "mailbox" / "the mail". Rewrite before the switch gate.
 * "mailbox" is always remapped (not a catalog animal). Bare "mail" only in switch phrases.
 */
export function fixBuddySwitchTranscript(transcript: string): string {
  let t = transcript;
  if (/\bmailbox\b/i.test(t)) {
    t = t.replace(/\bmailbox\b/gi, "male fox");
  }
  if (
    /\b(switch|swap|become|change|turn into|make yourself|be a|be the|zmień|przełącz|bądź)\b/i.test(
      t,
    ) &&
    /\b(?:the\s+)?mails?\b/i.test(t)
  ) {
    t = t.replace(/\b(?:the\s+)?mails?\b/gi, "male fox");
  }
  return t;
}

/**
 * Cheap gate: only offer switch_buddy when the utterance looks like a real switch ask.
 * "Ask the fox" deflection is intentionally excluded.
 */
export function needsBuddySwitch(transcript: string): boolean {
  const t = fixBuddySwitchTranscript(transcript).toLowerCase().replace(/\s+/g, " ").trim();
  if (!t) return false;
  // Deflection / listing — not a switch.
  if (
    /\b(ask (the )?(cat|dog|fox|panda|caveman|ug)|who else|other animals|other buddies)\b/i.test(
      t,
    )
  ) {
    if (!/\b(switch|become|change|swap|turn into|make (yourself|me)|be a|bądź|zmień|przełącz)\b/i.test(t)) {
      return false;
    }
  }
  return (
    /\b(switch|swap|become|change (to|into|your)|turn into|make yourself|be a |be the |be more |go back to)\b/i.test(
      t,
    ) ||
    // Explicit magic phrases (STT-friendly).
    /\b(switch|change|swap)\s+(gender|animal|tone|voice)\b/i.test(t) ||
    /zmień\s+(płe[cć]|zwierzę|ton|głos)/i.test(t) ||
    // Polish stems use non-ASCII letters — JS \b is ASCII-only, so no trailing \b.
    /(?:^|\s)(zmień|przełącz|zostań|bądź|przebierz|zmien)(?:\s|$|[!?.])/i.test(t) ||
    /\b(change|switch).{0,24}\b(cat|dog|fox|panda|caveman|ug|male|female|rude|funny|kind|sarcastic|grumpy)\b/i.test(
      t,
    ) ||
    /\b(cat|dog|fox|panda|caveman|ug|male|female|rude|funny|kind|sarcastic|grumpy)\b.{0,16}\b(please|now|instead)\b/i.test(
      t,
    )
  );
}
