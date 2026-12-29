import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "./speakLang.js";

/** Short spoken status while Serper runs — keeps the delay from feeling like a hang. */
export function searchFillerLine(persona: Persona): string {
  if (persona.animal === "caveman") {
    return pickSpeak(speakLang(persona.speakingLanguage), {
      en: "Ugh. Me look in sky-wires. Wait.",
      pl: "Ugh. Me szukać w niebo-drutach. Czekaj.",
      fr: "Ugh. Moi chercher fils-ciel. Attends.",
      es: "Ugh. Yo mirar hilos-cielo. Espera.",
      hi: "उफ़। मे आसमान-तार देख। रुको।",
    });
  }
  const tone = persona.tone;
  const lines = pickSpeak(speakLang(persona.speakingLanguage), {
    en: {
      rude: ["Hang on, I'm googling it. Don't hover.", "Ugh, fine, checking the internet."],
      funny: [
        "[curious] Hold up, raiding the internet real quick.",
        "One sec, bribing the search engine.",
      ],
      kind: ["Give me a moment, I'm looking that up online.", "Just a second, searching for you."],
      sarcastic: [
        "[sarcastic] Wow, a fact check. How novel. Searching.",
        "Consulting the infinite scroll. Back in a sec.",
      ],
      grumpy: [
        "[sighs] Fine. Searching. One sec.",
        "[exhales] Of course. Looking it up.",
      ],
    },
    pl: {
      rude: ["Czekaj, googluję. Nie stój nade mną.", "No dobra, sprawdzam w sieci."],
      funny: [
        "[curious] Sekunda, robię rajd po internecie.",
        "Zaraz, przekupuję wyszukiwarkę.",
      ],
      kind: ["Daj mi chwilę, sprawdzam to w sieci.", "Sekundka, szukam dla ciebie."],
      sarcastic: [
        "[sarcastic] O, fakty. Jakie nowatorskie. Szukam.",
        "Konsultuję nieskończony scroll. Zaraz wracam.",
      ],
      grumpy: [
        "[sighs] No dobra. Szukam. Sekunda.",
        "[exhales] No jasne. Googluję.",
      ],
    },
    fr: {
      rude: ["Attends, je google. Ne reste pas collé.", "Bon, je vérifie sur le net."],
      funny: [
        "[curious] Une sec, raid sur internet.",
        "Une sec, je soudole le moteur de recherche.",
      ],
      kind: ["Un instant, je cherche en ligne.", "Une seconde, je cherche pour toi."],
      sarcastic: [
        "[sarcastic] Wow, un fact-check. Quelle nouveauté. Recherche.",
        "Je consulte le scroll infini. Je reviens.",
      ],
      grumpy: [
        "[sighs] Bon. Je cherche. Une sec.",
        "[exhales] Évidemment. Je google.",
      ],
    },
    es: {
      rude: ["Aguanta, estoy googlando. No te pegues.", "Bueno, checo en internet."],
      funny: [
        "[curious] Un toque, raid a internet.",
        "Un segundo, soborno al buscador.",
      ],
      kind: ["Dame un momento, lo busco en línea.", "Un segundo, busco por ti."],
      sarcastic: [
        "[sarcastic] Wow, fact-check. Qué novedad. Buscando.",
        "Consulto el scroll infinito. Ya vuelvo.",
      ],
      grumpy: [
        "[sighs] Bueno. Busco. Un toque.",
        "[exhales] Claro. Googlando.",
      ],
    },
  } as const);
  const pool = lines[tone];
  return pool[Math.floor(Math.random() * pool.length)]!;
}
