/**
 * First-run onboarding: name → home city → likes. Skippable any time.
 * Shared by Stick / web / future apps; Hermes & OpenClaw read the same profile facts.
 */

import type { OnboardingStatus, Persona, SpeakingLanguage } from "@yapbuddy/protocol";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { buddies } from "../db/schema.js";
import { pickSpeak, speakLang } from "../voice/speakLang.js";
import { containsSensitiveData, redactSensitiveText } from "../voice/sensitiveData.js";
import { extractFacts, mergeFactsIntoBrief, parseBriefFacts } from "./memoryFacts.js";
import { buddyToPersona } from "./persona.js";

export const ONBOARDING_ACTIVE = new Set<OnboardingStatus>([
  "needed",
  "asking_name",
  "asking_city",
  "asking_likes",
]);

export function onboardingActive(status: string | undefined | null): boolean {
  return ONBOARDING_ACTIVE.has((status ?? "needed") as OnboardingStatus);
}

const SKIP_RE =
  /(?<!\p{L})(skip|later|not now|pass|pomiń|pomin|później|nie teraz|plus tard|passer|saltar|luego|बाद में|छोड़ो|छोडो)(?!\p{L})/iu;

// STT hears a lone "skip" as keep/steep/skipped (seen on staging: lives "Keep", likes "Steep").
// Whole utterance only, so "I like to keep fit" is still an answer.
const SKIP_MISHEARD_RE = /^\W*(keep|steep|skipped)\W*$/iu;

export function wantsOnboardingSkip(text: string): boolean {
  const t = text.trim();
  return SKIP_RE.test(t) || SKIP_MISHEARD_RE.test(t);
}

// A greeting is not a name ("Hello" was saved as one); re-ask instead.
const NOT_A_NAME_RE = /^(hello|hi|hey|yes|yeah|no|nope|ok|okay|hmm|what|huh|cześć|czesc|salut|bonjour|hola|नमस्ते)$/iu;

function cleanAnswer(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:i'?m|i am|my name is|it'?s|jestem|nazywam się|je m'appelle|je suis|me llamo|soy|मेरा नाम|मैं)\s+/iu, "")
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

export function parseName(text: string): string | null {
  const facts = extractFacts(text);
  const fromFact = facts.find((f) => f.key === "name")?.value;
  if (fromFact) return fromFact;
  const cleaned = cleanAnswer(text);
  if (cleaned.length < 2 || cleaned.length > 40) return null;
  if (/\s{2,}/.test(cleaned)) return null;
  const words = cleaned.split(/\s+/);
  if (words.length > 3) return null;
  if (wantsOnboardingSkip(cleaned)) return null;
  if (NOT_A_NAME_RE.test(cleaned)) return null;
  return cleaned;
}

function parseCity(text: string): string | null {
  const facts = extractFacts(text);
  const fromFact = facts.find((f) => f.key === "lives")?.value;
  if (fromFact) return fromFact;
  const cleaned = cleanAnswer(text);
  if (cleaned.length < 2 || cleaned.length > 60) return null;
  if (wantsOnboardingSkip(cleaned)) return null;
  return cleaned;
}

function parseLikes(text: string): string | null {
  const facts = extractFacts(text);
  const fromFact = facts.find((f) => f.key === "likes")?.value;
  if (fromFact) return fromFact;
  const cleaned = cleanAnswer(text);
  if (cleaned.length < 2) return null;
  if (wantsOnboardingSkip(cleaned)) return null;
  return cleaned.slice(0, 80);
}

function question(step: OnboardingStatus, lang: SpeakingLanguage, tone: Persona["tone"]): string {
  const s = speakLang(lang);
  if (step === "asking_city") {
    return pickSpeak(s, {
      en:
        tone === "rude"
          ? "City. Where do you actually live?"
          : tone === "sarcastic"
            ? "And which city do you grace with your presence?"
            : tone === "kind"
              ? "Nice. Which city do you call home?"
              : tone === "grumpy"
                ? "[sighs] Fine. Which city do you live in?"
                : "Cool. Which city are you in?",
      pl:
        tone === "rude"
          ? "Miasto. Gdzie mieszkasz?"
          : tone === "grumpy"
            ? "[sighs] No dobra. W jakim mieście mieszkasz?"
            : "Super. W jakim mieście mieszkasz?",
      fr:
        tone === "rude"
          ? "Ville. Tu habites où ?"
          : tone === "grumpy"
            ? "[sighs] Bon. Tu habites dans quelle ville ?"
            : "Super. Tu habites dans quelle ville ?",
      es:
        tone === "grumpy"
          ? "[sighs] Bueno. ¿En qué ciudad vives?"
          : "Órale. ¿En qué ciudad vives?",
      hi:
        tone === "grumpy"
          ? "[sighs] ठीक। तुम किस शहर में रहते हो?"
          : "अच्छा। तुम किस शहर में रहते हो?",
    });
  }
  if (step === "asking_likes") {
    return pickSpeak(s, {
      en:
        tone === "rude"
          ? "One thing you like. Food, hobby, whatever. Go."
          : tone === "grumpy"
            ? "[sighs] Last one, name one thing you like."
            : "Last one, name one thing you like.",
      pl:
        tone === "grumpy"
          ? "[sighs] Ostatnie, powiedz jedną rzecz, którą lubisz."
          : "Ostatnie, powiedz jedną rzecz, którą lubisz.",
      fr:
        tone === "grumpy"
          ? "[sighs] Dernière, dis une chose que tu aimes."
          : "Dernière, dis une chose que tu aimes.",
      es:
        tone === "grumpy"
          ? "[sighs] Última, dime una cosa que te guste."
          : "Última, dime una cosa que te guste.",
      hi:
        tone === "grumpy"
          ? "[sighs] आख़िरी, एक चीज़ बताओ जो तुम्हें पसंद है।"
          : "आख़िरी, एक चीज़ बताओ जो तुम्हें पसंद है।",
    });
  }
  // asking_name / needed
  return pickSpeak(s, {
    en:
      tone === "rude"
        ? "Quick. What's your name? Or say skip."
        : tone === "kind"
          ? "Hey, what's your name? You can say skip anytime."
          : tone === "grumpy"
            ? "[sighs] Fine. What's your name? Or say skip."
            : "Hey! What's your name? Say skip if you'd rather not.",
    pl:
      tone === "grumpy"
        ? "[sighs] No dobra. Jak masz na imię? Albo powiedz pomiń."
        : "Hej! Jak masz na imię? Możesz powiedzieć pomiń.",
    fr:
      tone === "grumpy"
        ? "[sighs] Bon. Tu t'appelles comment ? Ou dis passer."
        : "Salut ! Tu t'appelles comment ? Dis passer si tu veux pas.",
    es:
      tone === "grumpy"
        ? "[sighs] Bueno. ¿Cómo te llamas? O di saltar."
        : "¡Ey! ¿Cómo te llamas? Di saltar si no quieres.",
    hi:
      tone === "grumpy"
        ? "[sighs] ठीक। नाम क्या है? या छोड़ो कहो।"
        : "नमस्ते! तुम्हारा नाम क्या है? छोड़ना हो तो छोड़ो कहो।",
  });
}

function wrapUp(lang: SpeakingLanguage, name: string | undefined): string {
  const s = speakLang(lang);
  const n = (name ?? "").trim();
  return pickSpeak(s, {
    en: n ? `Got it, ${n}. I'm your buddy, talk whenever.` : "Got it. I'm your buddy, talk whenever.",
    pl: n ? `Jasne, ${n}. Jestem twoim buddy, gadaj kiedy chcesz.` : "Jasne. Jestem twoim buddy, gadaj kiedy chcesz.",
    fr: n ? `Compris, ${n}. Je suis ton buddy, parle quand tu veux.` : "Compris. Je suis ton buddy, parle quand tu veux.",
    es: n ? `Listo, ${n}. Soy tu buddy, habla cuando quieras.` : "Listo. Soy tu buddy, habla cuando quieras.",
    hi: n ? `ठीक, ${n}। मैं तुम्हारा बडी हूँ, जब चाहो बात करो।` : "ठीक। मैं तुम्हारा बडी हूँ, जब चाहो बात करो।",
  });
}

function skippedLine(lang: SpeakingLanguage): string {
  return pickSpeak(speakLang(lang), {
    en: "All good. We can chat cold. Ask me anything.",
    pl: "Spoko. Możemy na zimno. Pytaj o co chcesz.",
    fr: "OK. On peut y aller à froid. Demande ce que tu veux.",
    es: "Va. Podemos en frío. Pregunta lo que sea.",
    hi: "ठीक है। बिना परिचय भी चल जाएगा। जो पूछना हो पूछो।",
  });
}

export type OnboardingTurnResult = {
  handled: true;
  replyText: string;
  persona: Persona;
  /** Onboarding turns are free (no billing consume). */
  unbilled: true;
};

export async function setOnboardingStatus(
  db: Db,
  buddyId: string,
  status: OnboardingStatus,
): Promise<Persona> {
  await db.update(buddies).set({ onboardingStatus: status }).where(eq(buddies.id, buddyId));
  const rows = await db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
  return buddyToPersona(rows[0]!);
}

export async function skipOnboarding(db: Db, buddyId: string): Promise<Persona> {
  return setOnboardingStatus(db, buddyId, "skipped");
}

/**
 * Welcome kickoff / reconnect: advance `needed` → `asking_name`, else resume current step.
 * Does not reset mid-flow (asking_city / asking_likes).
 */
export async function beginOnboarding(db: Db, buddyId: string): Promise<{ persona: Persona; prompt: string }> {
  const rows = await db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
  const buddy = rows[0];
  if (!buddy) throw new Error("buddy_missing");
  let persona = buddyToPersona(buddy);
  let status = (persona.onboardingStatus ?? "needed") as OnboardingStatus;
  if (status === "needed") {
    persona = await setOnboardingStatus(db, buddyId, "asking_name");
    status = "asking_name";
  }
  return {
    persona,
    prompt: question(status, persona.speakingLanguage, persona.tone),
  };
}

async function saveFacts(
  db: Db,
  buddyId: string,
  facts: Array<{ key: string; value: string }>,
  homeCity?: string,
): Promise<void> {
  const rows = await db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1);
  const buddy = rows[0];
  if (!buddy) return;
  const brief = mergeFactsIntoBrief(buddy.memoryBrief ?? "", facts, 1200);
  const updates: Partial<typeof buddies.$inferInsert> = {};
  if (brief !== buddy.memoryBrief) updates.memoryBrief = redactSensitiveText(brief);
  if (homeCity !== undefined) {
    const city = homeCity.slice(0, 80);
    if (!containsSensitiveData(city)) updates.homeCity = city;
  }
  if (Object.keys(updates).length) {
    await db.update(buddies).set(updates).where(eq(buddies.id, buddyId));
  }
}

/**
 * Intercept a user turn while onboarding is active.
 * Returns null if onboarding is inactive (normal pipeline should run).
 */
export async function handleOnboardingTurn(
  db: Db,
  buddyId: string,
  transcript: string,
  persona: Persona,
): Promise<OnboardingTurnResult | null> {
  const status = persona.onboardingStatus ?? "needed";
  if (!onboardingActive(status)) return null;

  const lang = speakLang(persona.speakingLanguage);
  const text = transcript.trim();

  if (wantsOnboardingSkip(text) || status === "needed") {
    // First touch: start asking, but if they said skip on the opener, bail.
    if (status === "needed") {
      if (wantsOnboardingSkip(text)) {
        const next = await skipOnboarding(db, buddyId);
        return { handled: true, replyText: skippedLine(lang), persona: next, unbilled: true };
      }
      // Try to harvest a name from their first utterance, else ask.
      const name = parseName(text);
      if (name) {
        await saveFacts(db, buddyId, [{ key: "name", value: name }]);
        const next = await setOnboardingStatus(db, buddyId, "asking_city");
        return {
          handled: true,
          replyText: question("asking_city", lang, persona.tone),
          persona: next,
          unbilled: true,
        };
      }
      const next = await setOnboardingStatus(db, buddyId, "asking_name");
      return {
        handled: true,
        replyText: question("asking_name", lang, persona.tone),
        persona: next,
        unbilled: true,
      };
    }
    if (wantsOnboardingSkip(text)) {
      const next = await skipOnboarding(db, buddyId);
      return { handled: true, replyText: skippedLine(lang), persona: next, unbilled: true };
    }
  }

  if (status === "asking_name") {
    const name = parseName(text);
    if (!name) {
      return {
        handled: true,
        replyText: question("asking_name", lang, persona.tone),
        persona,
        unbilled: true,
      };
    }
    await saveFacts(db, buddyId, [{ key: "name", value: name }]);
    const next = await setOnboardingStatus(db, buddyId, "asking_city");
    return {
      handled: true,
      replyText: question("asking_city", lang, persona.tone),
      persona: next,
      unbilled: true,
    };
  }

  if (status === "asking_city") {
    const city = parseCity(text);
    if (!city) {
      return {
        handled: true,
        replyText: question("asking_city", lang, persona.tone),
        persona,
        unbilled: true,
      };
    }
    await saveFacts(db, buddyId, [{ key: "lives", value: city }], city);
    const next = await setOnboardingStatus(db, buddyId, "asking_likes");
    return {
      handled: true,
      replyText: question("asking_likes", lang, persona.tone),
      persona: next,
      unbilled: true,
    };
  }

  if (status === "asking_likes") {
    const likes = parseLikes(text);
    if (!likes) {
      return {
        handled: true,
        replyText: question("asking_likes", lang, persona.tone),
        persona,
        unbilled: true,
      };
    }
    await saveFacts(db, buddyId, [{ key: "likes", value: likes }]);
    const next = await setOnboardingStatus(db, buddyId, "done");
    const facts = parseBriefFacts(
      (await db.select().from(buddies).where(eq(buddies.id, buddyId)).limit(1))[0]?.memoryBrief ?? "",
    );
    return {
      handled: true,
      replyText: wrapUp(lang, facts.name),
      persona: next,
      unbilled: true,
    };
  }

  return null;
}

/** Snapshot for Hermes / OpenClaw / Account. */
export function userProfileFromBuddy(buddy: {
  homeCity?: string | null;
  memoryBrief?: string | null;
  onboardingStatus?: string | null;
}) {
  const facts = parseBriefFacts(buddy.memoryBrief ?? "");
  return {
    name: facts.name ?? "",
    homeCity: (buddy.homeCity ?? "").trim() || facts.lives || "",
    likes: facts.likes ?? "",
    dislikes: facts.dislikes ?? "",
    onboardingStatus: (buddy.onboardingStatus ?? "needed") as OnboardingStatus,
  };
}
