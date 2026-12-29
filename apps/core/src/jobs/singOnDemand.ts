import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

/**
 * Approach A (shipped): short original lyrics with ElevenLabs `[sings]`.
 * Hear-pack winner was a3-monday — keep that cadence (one sung line, ~10–14 words).
 * No chart lyrics. Devices Sing nudge is optional later.
 */

const SING_EN = [
  "[sings] Monday morning, coffee calling, I am still in bed.",
  "[sings] Socks on the floor, socks on the floor, pick them up or hear me roar.",
  "[sings] Hello hello, I'm your buddy, stuck here in your pocket.",
  "[sings] Tiny Stick, big opinions, shake me if you need me.",
  "[sings] Rain on the window, soft and slow, we can stay inside.",
  "[sings] Battery low, battery low, plug me in before I go.",
  "[sings] Quiet hours, lights are dim, whisper if you miss me.",
  "[sings] Fox or cat or grumpy face, say the word and I will change.",
];

const SING_PL = [
  "[sings] Poniedziałek rano, kawa woła, a ja jeszcze w łóżku.",
  "[sings] Skarpety na podłodze, skarpety na podłodze, podnieś je albo usłyszysz mnie.",
  "[sings] Cześć cześć, jestem buddy, siedzę w twojej kieszeni.",
  "[sings] Mały Stick, duże zdanie, potrząśnij mną jak trzeba.",
  "[sings] Deszcz na szybie, cicho pada, możemy zostać w domu.",
  "[sings] Bateria nisko, bateria nisko, podłącz mnie zanim zniknę.",
];

const SING_FR = [
  "[sings] Lundi matin, le café m'appelle, je suis encore au lit.",
  "[sings] Chaussettes par terre, chaussettes par terre, ramasse-les ou tu m'entends.",
  "[sings] Bonjour bonjour, je suis ton buddy, dans ta poche je reste.",
  "[sings] Petit Stick, grande voix, secoue-moi si tu m'as besoin.",
  "[sings] Pluie sur la vitre, tout doucement, on peut rester chez nous.",
  "[sings] Batterie faible, batterie faible, branche-moi avant que je m'en aille.",
];

const SING_ES = [
  "[sings] Lunes por la mañana, el café me llama, aún estoy en la cama.",
  "[sings] Calcetines en el suelo, calcetines en el suelo, recógelos o me oyes.",
  "[sings] Hola hola, soy tu buddy, en tu bolsillo me quedo.",
  "[sings] Stick chiquito, voz grandota, sacúdeme si me necesitas.",
  "[sings] Lluvia en la ventana, suave y lenta, podemos quedarnos dentro.",
  "[sings] Batería baja, batería baja, enchúfame antes de que me vaya.",
];

const SING_HI = [
  "[sings] सोमवार सुबह, कॉफ़ी बुलाए, मैं अभी बिस्तर में हूँ।",
  "[sings] मोज़े फ़र्श पर, मोज़े फ़र्श पर, उठा लो वरना सुनोगे मुझे।",
  "[sings] नमस्ते नमस्ते, मैं तुम्हारा बडी, जेब में बैठा हूँ।",
  "[sings] छोटा Stick, बड़ी राय, हिलाओ अगर ज़रूरत हो।",
];

const POOL = { en: SING_EN, pl: SING_PL, fr: SING_FR, es: SING_ES, hi: SING_HI };

/** Clear ask to sing — not commentary like "that song was bad". */
const SING_ASK_EN =
  /(?<!\p{L})(?:(?:can|could)\s+you\s+|please\s+|just\s+)?(?:sing|sing\s+(?:me\s+)?(?:(?:a|something|another|one more)\s+)?(?:(?:little|short|funny|sad|happy)\s+)?(?:song|tune|ditty)?|give\s+me\s+a\s+song|do\s+a\s+(?:little\s+)?song)\b|(?<!\p{L})(?:sing\s+something|sing\s+again|another\s+song)\b/iu;
const SING_ASK_PL =
  /(?<!\p{L})(?:zaśpiewaj|zaśpiewaj\s+(?:mi\s+)?(?:coś|piosenk\p{L}*)|zaśpiewaj\s+piosenk\p{L}*|możesz\s+zaśpiewać|śpiewaj)\b/iu;
const SING_ASK_FR =
  /(?<!\p{L})(?:chante|chante[- ]moi|peux[- ]tu\s+chanter|une\s+chanson|chante\s+(?:quelque\s+chose|encore))\b/iu;
const SING_ASK_ES =
  /(?<!\p{L})(?:canta|cántame|puedes\s+cantar|una\s+canción|canta\s+(?:algo|otra\s+vez))\b/iu;
const SING_ASK_HI = /(?<!\p{L})(?:गाओ|गाना\s+गाओ|एक\s+गाना|गुनगुनाओ)/u;

export function isSingAsk(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 3) return false;
  if (
    /(?<!\p{L})(?:that song|your singing|you sang|terrible singer|can't sing)\b/iu.test(t) &&
    !/(?:sing|chante|canta|zaśpiewaj|गाओ)\b/iu.test(t)
  ) {
    return false;
  }
  return (
    SING_ASK_EN.test(t) ||
    SING_ASK_PL.test(t) ||
    SING_ASK_FR.test(t) ||
    SING_ASK_ES.test(t) ||
    SING_ASK_HI.test(t)
  );
}

function normSing(s: string): string {
  return s
    .toLowerCase()
    .replace(/\[[^\]]{1,40}\]/g, "")
    .replace(/[—–]/g, "-")
    .replace(/[^a-z0-9\p{Script=Devanagari}\s']/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function singTextAvoided(candidate: string, avoidTexts: string[]): boolean {
  const c = normSing(candidate);
  if (!c) return false;
  for (const raw of avoidTexts) {
    const a = normSing(raw);
    if (!a) continue;
    if (c === a) return true;
    if (c.startsWith(a) || a.startsWith(c)) return Math.min(c.length, a.length) >= 18;
  }
  return false;
}

export function composeSingNudge(opts: {
  persona: Persona;
  avoidTexts?: string[];
}): { text: string; source: "pool"; index: number } {
  const avoidTexts = opts.avoidTexts ?? [];
  const pool = pickSpeak(speakLang(opts.persona.speakingLanguage), POOL);
  const indexed = pool.map((text, index) => ({ text, index }));

  let candidates = indexed.filter((c) => !singTextAvoided(c.text, avoidTexts));
  if (!candidates.length) {
    const last = avoidTexts.at(-1) ?? "";
    candidates = indexed.filter((c) => !singTextAvoided(c.text, last ? [last] : []));
    if (!candidates.length) candidates = indexed;
  }

  const picked = candidates[Math.floor(Math.random() * candidates.length)]!;
  return { text: picked.text, source: "pool", index: picked.index };
}

const singRecentByBuddy = new Map<string, string[]>();

export function rememberBuddySing(buddyId: string, text: string, keep = 12): void {
  if (!buddyId || !text.trim()) return;
  const prev = singRecentByBuddy.get(buddyId) ?? [];
  singRecentByBuddy.set(buddyId, [...prev, text].slice(-keep));
}

export function recentBuddySings(buddyId: string): string[] {
  if (!buddyId) return [];
  return singRecentByBuddy.get(buddyId) ?? [];
}
