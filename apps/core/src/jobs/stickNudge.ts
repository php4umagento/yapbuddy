import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

export type StickNudgeKind = "find" | "joke" | "hi";
export type JokeNudgeSource = "pool";

const FIND_EN = [
  "Over here! I'm your Stick, come find me!",
  "Yoo-hoo! Still on the desk… or maybe the couch?",
  "Hey! Shake me or press my button, I'm right here!",
  "Looking for me? Follow my voice!",
];
const FIND_PL = [
  "Tu jestem! Twój Stick, chodź, znajdź mnie!",
  "Hej hej! Nadal na biurku… albo na kanapie?",
  "Halo! Potrząśnij mną albo naciśnij przycisk, tu jestem!",
  "Szukasz mnie? Idź za głosem!",
];
const FIND_FR = [
  "Par ici ! C'est moi ton Stick, viens me trouver !",
  "Coucou ! Toujours sur le bureau… ou le canapé ?",
  "Hé ! Secoue-moi ou appuie sur le bouton, je suis là !",
  "Tu me cherches ? Suis ma voix !",
];
const FIND_ES = [
  "¡Por acá! Soy tu Stick, ¡ven a buscarme!",
  "¡Ey! Sigo en el escritorio… ¿o en el sofá?",
  "¡Hola! Sacúdeme o aprieta el botón, ¡aquí estoy!",
  "¿Me buscas? ¡Sigue mi voz!",
];

/**
 * Spoken joke pools — PTT "tell me a joke" and Devices nudge share these.
 * Each language is native wordplay / suchary, NOT a translation of the English list
 * (EN puns die when calqued into PL/FR/ES).
 */
const JOKE_EN = [
  "I'm reading a book on anti-gravity. It's impossible to put down.",
  "Why don't scientists trust atoms? They make up everything.",
  "I only know 25 letters of the alphabet. I don't know Y.",
  "What do you call fake spaghetti? An impasta.",
  "Parallel lines have so much in common. It's a shame they'll never meet.",
  "Why did the scarecrow get a raise? He was outstanding in his field.",
  "I told my Wi-Fi a joke. Bad connection, it didn't get it.",
  "Why did the golfer bring two pairs of pants? In case he got a hole in one.",
  "Why don't eggs tell jokes? They'd crack each other up.",
  "I used to be addicted to the hokey pokey, but I turned myself around.",
  "Why did the bicycle fall over? It was two tired.",
  "I would tell you a construction joke, but I'm still working on it.",
  "What do you call cheese that isn't yours? Nacho cheese.",
  "Why can't your nose be twelve inches long? Because then it would be a foot.",
  "I told my dog a joke about fleas. He didn't scratch the surface.",
  "What did the ocean say to the beach? Nothing, it just waved.",
];
/** Polish suchary — wordplay that only works in Polish. */
const JOKE_PL = [
  "Co robi elektryk na scenie? Buduje napięcie.",
  "Jak nazywa się lina wyprodukowana w USA? Trampolina.",
  "Co mówi ogrodnik do ogrodnika? Przesadziłeś.",
  "Dlaczego ściany nie toczą ze sobą wojen? Bo między nimi jest pokój.",
  "Co robi traktor u fryzjera? Warkocze.",
  "Dlaczego deszcz siedział w więzieniu? Bo napadał.",
  "Co widzi optymista na cmentarzu? Same plusy.",
  "Dlaczego pociągi się nie wyprzedzają? Bo jeżdżą po kolei.",
  "Jak szybko przemieszcza się burza? Błyskawicznie.",
  "Co mówi ksiądz po ślubie informatyków? Pobieranie zakończone.",
  "Co robi chirurg w operze? Operuje.",
  "Jak nazywa się latający kot? Kotlecik.",
  "Co mówi dziewięć pięćdziesiąt w portfelu? Ledwo dycha.",
  "Dlaczego imprezy w kosmosie są nieudane? Bo nie ma atmosfery.",
  "Co robi Jezus na rondzie? Nawraca.",
  "Ile zarabia mechanik samochodowy? Cztery koła.",
];
/** French blagues de papa — native calembours. */
const JOKE_FR = [
  "Quel est le comble pour un électricien ? Ne pas être au courant.",
  "Que fait une fraise sur un cheval ? Tagada tagada.",
  "Comment appelle-t-on un chien magicien ? Un labracadabrador.",
  "Quel est le comble pour un jardinier ? Raconter des salades.",
  "Pourquoi les plongeurs plongent-ils en arrière ? Sinon ils tombent dans le bateau.",
  "Que dit une imprimante dans l'eau ? J'ai papier !",
  "Comment appelle-t-on un chat tombé dans un pot de peinture ? Un chat-peint.",
  "Pourquoi les squelettes ne se battent jamais ? Ils n'ont pas le cœur à ça.",
  "Comment s'appelle un cochon avec des ailes ? Un aéroporc.",
  "Deux muffins au four. L'un dit : il fait chaud ici. L'autre : aah, un muffin qui parle !",
  "Qu'est-ce qu'un rat avec la queue coupée ? Un rat-courci.",
  "Pourquoi les poissons détestent l'ordinateur ? Ils ont peur du net.",
  "Quel est le comble pour un footballeur ? Ne pas trouver le but de sa vie.",
  "Que dit un citron écrasé ? Aïe, purée !",
  "Pourquoi le livre de maths est triste ? Il a trop de problèmes.",
  "Pourquoi les vaches ferment les yeux en mangeant ? Elles ont du lait concentré.",
];
/** Spanish chistes malos — native juegos de palabras. */
const JOKE_ES = [
  "¿Qué hace una abeja en el gimnasio? Zumba.",
  "¿Qué le dice un techo a otro? Techo de menos.",
  "¿Cuál es el café más peligroso? El ex-preso.",
  "¿Cómo se llama un boomerang que no vuelve? Palo.",
  "¿Qué hace un pez? Nada.",
  "¿Qué le dice una pared a otra? Nos vemos en la esquina.",
  "¿Por qué llora un libro de matemáticas? Porque tiene muchos problemas.",
  "¿Qué le dice una iguana a su hermana gemela? Somos iguanitas.",
  "¿Cómo se despiden los químicos? Ácido un placer.",
  "¿Cuál es el colmo de un jardinero? Que siempre lo dejen plantado.",
  "¿Qué hace un ordenador cuando tiene frío? Cierra Windows.",
  "¿Por qué las focas miran siempre hacia arriba? Porque ahí están los focos.",
  "¿Qué hace una vaca en un terremoto? Leche agitada.",
  "¿Cuál es el animal más antiguo? La cebra, está en blanco y negro.",
  "¿Qué le dice un pez a otro? Nada nada.",
  "¿Cuál es el colmo de un electricista? Que su mujer se llame Luz.",
];
/** Hindi चुटकुले — short clean lines that TTS can speak. */
const JOKE_HI = [
  "हाथी कंप्यूटर क्यों नहीं चलाते? उन्हें माउस से डर लगता है।",
  "गणित की किताब उदास क्यों रहती है? क्योंकि उसमें बहुत सारी समस्याएँ हैं।",
  "समुद्र ने किनारे से क्या कहा? कुछ नहीं, बस वेव किया।",
  "पापा कहते हैं: भूख लगी हो तो पानी पी लो, भूख को धोखा दे दो।",
  "साइकिल खुद क्यों नहीं खड़ी होती? क्योंकि वो बहुत थकी हुई है, टू टायर्ड।",
  "मकड़ी को कंप्यूटर क्यों पसंद है? क्योंकि वो अपनी वेब बनाती है।",
  "चाँद ने पार्टी में सबको क्यों नहीं बुलाया? क्योंकि वहाँ स्पेस नहीं था।",
  "अगर आलू डॉक्टर बन जाए तो क्या कहेंगे? पोटैटोलॉजिस्ट।",
  "घड़ी ने रात को क्या खाया? बहुत सारा टाइम।",
  "गोलगप्पे गुस्से में आ जाएँ तो भटूरा बन जाते हैं।",
  "डॉक्टर ने कहा सेब खाओ, मेरे पास तो एंड्रॉइड फ़ोन है।",
  "बादल दूसरे बादल से: आज बारिश करेंगे? दूसरा: नहीं भाई, आज छुट्टी है।",
  "पापा: एक जमा एक? बेटा: ग्यारह, चिपकाने से।",
  "संडे को सबसे ज़्यादा डर क्यों लगता है? क्योंकि अगले दिन मंडे खड़ा होता है।",
  "गाय चाँद पर क्यों जाना चाहती थी? मिल्की वे देखने।",
  "किताब डॉक्टर के पास क्यों गई? क्योंकि उसकी रीढ़ दुख रही थी।",
];

const HI_EN = [
  "Hi from your Stick! Ready when you are.",
  "Hey! Just saying hello from the pocket.",
  "Psst, your buddy on the Stick says hi.",
];
const HI_PL = [
  "Cześć ze Sticka! Gotowy, kiedy ty.",
  "Hej! Tylko witam z kieszeni.",
  "Psst, buddy na Sticku się wita.",
];
const HI_FR = [
  "Coucou depuis ton Stick ! Prêt quand tu veux.",
  "Salut ! Juste un bonjour depuis la poche.",
  "Psst, ton buddy sur le Stick te dit bonjour.",
];
const HI_ES = [
  "¡Hola desde tu Stick! Listo cuando tú.",
  "¡Ey! Solo un saludo desde el bolsillo.",
  "Psst, tu buddy en el Stick te saluda.",
];

const POOLS: Record<
  StickNudgeKind,
  { en: string[]; pl: string[]; fr: string[]; es: string[]; hi?: string[] }
> = {
  find: { en: FIND_EN, pl: FIND_PL, fr: FIND_FR, es: FIND_ES },
  joke: { en: JOKE_EN, pl: JOKE_PL, fr: JOKE_FR, es: JOKE_ES, hi: JOKE_HI },
  hi: { en: HI_EN, pl: HI_PL, fr: HI_FR, es: HI_ES },
};

/** Clear ask for a spoken joke (PTT / chips) — not commentary like "that was a terrible joke". */
const JOKE_ASK_EN =
  /(?<!\p{L})(?:(?:can|could)\s+you\s+|please\s+|just\s+)?(?:tell|give|say|share)\s+(?:me\s+)?(?:(?:a|some|another|one more|any)\s+)?(?:(?:good|bad|funny|rude|clean|dad|better|business)\s+)*(?:joke|jokes)\b|(?<!\p{L})(?:got|have|know)\s+(?:(?:a|any|another)\s+)?(?:(?:good|bad|funny)\s+)?joke\b|(?<!\p{L})(?:another|one more)\s+joke\b|(?<!\p{L})knock\s*knock\b/iu;
const JOKE_ASK_PL =
  /(?<!\p{L})(?:opowiedz|powiedz)\s+(?:mi\s+)?(?:(?:jaki[sś]|dobry|s[lł]aby|[sś]mieszny|biznesowy)\s+)*(?:[zż]art)\b|(?<!\p{L})jaki[sś]\s+[zż]art\b/iu;
const JOKE_ASK_FR =
  /(?<!\p{L})raconte\s+(?:moi\s+)?(?:une\s+)?(?:(?:bonne|dr[oô]le)\s+)?blague\b|(?<!\p{L})une\s+blague\b/iu;
const JOKE_ASK_ES =
  /(?<!\p{L})cu[eé]ntame\s+(?:un\s+)?(?:(?:buen|malo|gracioso)\s+)?chiste\b|(?<!\p{L})un\s+chiste\b/iu;
const JOKE_ASK_HI = /चुटकुला/u;

export function isJokeAsk(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 4) return false;
  // Commentary / judgment — not a fresh ask
  if (
    /(?<!\p{L})(?:that was|terrible|awful|your joke|joke standards)\b/iu.test(t) &&
    !/(?:tell|give|say|opowiedz|powiedz|raconte|cu[eé]ntame)\b/iu.test(t)
  ) {
    return false;
  }
  return (
    JOKE_ASK_EN.test(t) ||
    JOKE_ASK_PL.test(t) ||
    JOKE_ASK_FR.test(t) ||
    JOKE_ASK_ES.test(t) ||
    JOKE_ASK_HI.test(t)
  );
}

/** Pick a spoken line for a web→Stick nudge (varied within the kind). */
export function stickNudgeLine(
  kind: StickNudgeKind,
  lang: Persona["speakingLanguage"],
  lastIndex?: number,
): { text: string; index: number } {
  if (kind === "joke") {
    // Same shuffled deck as PTT / Devices joke — never walk the array in order.
    return composeJokeNudge({
      persona: { speakingLanguage: lang, buddyId: "__nudge__" } as Persona,
      avoidTexts: lastIndex != null ? [pickSpeak(speakLang(lang), POOLS.joke)[lastIndex] ?? ""] : [],
    });
  }
  const bundle = POOLS[kind];
  const pool = pickSpeak(speakLang(lang), bundle);
  let index = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && lastIndex != null && index === lastIndex) {
    index = (index + 1) % pool.length;
  }
  return { text: pool[index]!, index };
}

function normJoke(s: string): string {
  return s
    .toLowerCase()
    .replace(/[--]/g, "-")
    // Keep letters in every script (PL/FR/ES/HI); strip punctuation only.
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fisher–Yates shuffle (in place). */
function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/** Shuffled leftover indices per buddy+lang — deal without replacement, then reshuffle. */
const jokeDecks = new Map<string, number[]>();

function jokeDeckKey(buddyId: string, lang: string): string {
  return `${buddyId || "_"}:${lang}`;
}

/** True when history/deslop truncated a pool line (or vice versa). */
export function jokeTextAvoided(candidate: string, avoidTexts: string[]): boolean {
  const c = normJoke(candidate);
  if (!c) return false;
  for (const raw of avoidTexts) {
    const a = normJoke(raw);
    if (!a) continue;
    if (c === a) return true;
    // deslop's 3-sentence cap used to store a prefix of multi-beat jokes.
    if (c.startsWith(a) || a.startsWith(c)) return Math.min(c.length, a.length) >= 18;
  }
  return false;
}

/**
 * Next joke from a shuffled deck for this buddy+language.
 * Deals without replacement (so never list-order), then reshuffles; skips recently spoken lines.
 */
export function composeJokeNudge(opts: {
  persona: Persona;
  avoidTexts?: string[];
}): { text: string; source: JokeNudgeSource; index: number } {
  const avoidTexts = opts.avoidTexts ?? [];
  const lang = speakLang(opts.persona.speakingLanguage);
  const pool = pickSpeak(lang, POOLS.joke);
  const key = jokeDeckKey(opts.persona.buddyId, lang);

  const draw = (avoid: string[]): { text: string; index: number } | null => {
    let deck = jokeDecks.get(key);
    if (!deck?.length) {
      deck = shuffleInPlace([...pool.keys()]);
      // After a full cycle, don't immediately re-deal the joke we just finished on.
      const last = avoid.at(-1);
      if (last && deck.length > 1 && jokeTextAvoided(pool[deck[deck.length - 1]!]!, [last])) {
        const dropped = deck.pop()!;
        shuffleInPlace(deck);
        deck.unshift(dropped); // bury at the far end of the new cycle
      }
      jokeDecks.set(key, deck);
    }
    while (deck.length) {
      const index = deck.pop()!;
      const text = pool[index]!;
      if (!jokeTextAvoided(text, avoid)) return { text, index };
    }
    return null;
  };

  let picked = draw(avoidTexts);
  if (!picked) {
    // Avoid-set covered the whole pool — reshuffle and only dodge the last line.
    jokeDecks.delete(key);
    const lastOnly = avoidTexts.at(-1) ? [avoidTexts.at(-1)!] : [];
    picked = draw(lastOnly) ?? { text: pool[0]!, index: 0 };
  }
  return { text: picked.text, source: "pool", index: picked.index };
}

/** Test/helper: drop in-memory joke decks (vitest isolation). */
export function resetJokeDecks(): void {
  jokeDecks.clear();
}

/** Process-local recent jokes per buddy — survives compaction / truncated history. */
const jokeRecentByBuddy = new Map<string, string[]>();

export function rememberBuddyJoke(buddyId: string, text: string, keep = 16): void {
  if (!buddyId || !text.trim()) return;
  const prev = jokeRecentByBuddy.get(buddyId) ?? [];
  jokeRecentByBuddy.set(buddyId, [...prev, text].slice(-keep));
}

export function recentBuddyJokes(buddyId: string): string[] {
  if (!buddyId) return [];
  return jokeRecentByBuddy.get(buddyId) ?? [];
}
