import type { Persona } from "@yapbuddy/protocol";
import { catalogLangSlug } from "@yapbuddy/protocol";
import { CHARACTER_CATALOG } from "../services/characters.js";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

/** Cooldown between shake reactions (Stick also cools ~25s). */
export const SHAKE_COOLDOWN_MS = 25_000;

/**
 * Female buddies: shake reaction uses the matching male catalog voice (one line only).
 * Persona / face stay female — just the TTS ID flips.
 */
export function shakeSpeakPersona(persona: Persona): Persona {
  if (persona.gender !== "female") return persona;
  const maleId = `${persona.animal}_${catalogLangSlug(persona.speakingLanguage)}_male`;
  const male = CHARACTER_CATALOG[maleId];
  if (!male) return persona;
  return { ...persona, voiceProviderVoiceId: male.voiceProviderVoiceId };
}

const SHAKE_EN = [
  "Hey! Easy on the shaking, I'm not a cocktail!",
  "Whoa, rollercoaster! My fur is all over the place.",
  "Shake shake shake… are we dancing, or did you lose something?",
  "Oi! I nearly spilled my thoughts. What was that for?",
  "If you're trying to wake me up, I'm already awake, and dizzy.",
  "Careful! One more shake and I'll start hiccupping.",
  "Was that an earthquake, or just you having fun?",
  "Put me down gently… unless that was a high-five with gravity.",
];

const SHAKE_PL = [
  "Hej! Nie trząś mną tak, nie jestem shakerem!",
  "Ło panie, rollercoaster! Sierść mi wstała.",
  "Trzęsiesz, trzęsiesz… tańczymy, czy coś zgubiłeś?",
  "Oj! Prawie wylałem myśli. Po co to było?",
  "Jak mnie budzisz, to już nie śpię, tylko mi się kręci.",
  "Ostrożnie! Jeszcze jedno potrząśnięcie i zacznę czkać.",
  "Trzęsienie ziemi, czy po prostu się bawisz?",
  "Połóż mnie delikatnie… chyba że to było przybicie piątki z grawitacją.",
];

const SHAKE_FR = [
  "Hé ! Doucement avec les secousses, je ne suis pas un cocktail !",
  "Oh là là, montagnes russes ! Mon poil est partout.",
  "Tu secoues, tu secoues… on danse ou tu as perdu quelque chose ?",
  "Oh ! J'ai failli renverser mes pensées. C'était pour quoi ?",
  "Si tu veux me réveiller, je suis déjà réveillé, et étourdi.",
  "Attention ! Encore une secousse et je fais des hoquets.",
  "Un séisme, ou juste toi qui t'amuses ?",
  "Pose-moi doucement… sauf si c'était un high-five avec la gravité.",
];

const SHAKE_ES = [
  "¡Ey! Suave con el sacudón, ¡no soy un coctel!",
  "¡Órale, montaña rusa! Se me despeinó el pelaje.",
  "Sacudes y sacudes… ¿bailamos o perdiste algo?",
  "¡Uy! Casi se me derraman los pensamientos. ¿Para qué fue eso?",
  "Si me quieres despertar, ya estoy despierto, y mareado.",
  "¡Cuidado! Otro sacudón y empiezo a hipar.",
  "¿Temblor, o solo te estás divirtiendo?",
  "Bájame suave… a menos que fuera un high-five con la gravedad.",
];

const SHAKE_BY_LANG = { en: SHAKE_EN, pl: SHAKE_PL, fr: SHAKE_FR, es: SHAKE_ES };

/** Pick a line that differs from `lastIndex` when possible. */
export function shakeLine(
  lang: Persona["speakingLanguage"],
  lastIndex: number | undefined,
): { text: string; index: number } {
  const pool = pickSpeak(speakLang(lang), SHAKE_BY_LANG);
  let index = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && lastIndex != null && index === lastIndex) {
    index = (index + 1) % pool.length;
  }
  return { text: pool[index]!, index };
}