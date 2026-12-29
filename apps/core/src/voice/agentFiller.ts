import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "./speakLang.js";

/** Spoken while waiting on Hermes / OpenClaw. */
export function agentFillerLine(persona: Persona): string {
  if (persona.animal === "caveman") {
    return pickSpeak(speakLang(persona.speakingLanguage), {
      en: "Ugh. Me ask big brain. Wait.",
      pl: "Ugh. Me pytać wielki mózg. Czekaj.",
      fr: "Ugh. Moi demander gros cerveau. Attends.",
      es: "Ugh. Yo preguntar cerebro grande. Espera.",
      hi: "उफ़। मे बड़ा दिमाग पूछ। रुको।",
    });
  }
  const tone = persona.tone;
  const lines = pickSpeak(speakLang(persona.speakingLanguage), {
    en: {
      rude: ["Hold on, asking the big brain. Don't vanish.", "Ugh, fine, pinging your agent."],
      funny: [
        "[curious] One sec, waking the agent from its nap.",
        "Bribing Hermes. Back in a flash.",
      ],
      kind: ["Give me a moment, I'm asking your agent.", "Just a second, checking with the agent."],
      sarcastic: [
        "[sarcastic] Oh good, a job for the agent. Searching… well, asking.",
        "Consulting the overqualified intern. Hang on.",
      ],
      grumpy: [
        "[sighs] Fine. Asking the agent. One sec.",
        "[exhales] Of course. Pinging your agent.",
      ],
    },
    pl: {
      rude: ["Czekaj, pytam większy mózg. Nie znikaj.", "No dobra, pinguję twojego agenta."],
      funny: [
        "[curious] Sekunda, budzę agenta z drzemki.",
        "Przekupuję Hermesa. Zaraz wracam.",
      ],
      kind: ["Daj chwilę, pytam twojego agenta.", "Sekundka, sprawdzam u agenta."],
      sarcastic: [
        "[sarcastic] O, robota dla agenta. Jakie nowatorskie.",
        "Konsultuję przebranżowanego stażystę. Czekaj.",
      ],
      grumpy: [
        "[sighs] No dobra. Pytam agenta. Sekunda.",
        "[exhales] No jasne. Pinguję agenta.",
      ],
    },
    fr: {
      rude: ["Attends, je demande au gros cerveau. Ne disparais pas.", "Bon, je ping ton agent."],
      funny: [
        "[curious] Une sec, je réveille l'agent.",
        "Je soudole Hermès. Je reviens.",
      ],
      kind: ["Un instant, je demande à ton agent.", "Une seconde, je vérifie avec l'agent."],
      sarcastic: [
        "[sarcastic] Oh, un job pour l'agent. Quelle nouveauté.",
        "Je consulte le stagiaire surqualifié. Attends.",
      ],
      grumpy: [
        "[sighs] Bon. Je demande à l'agent. Une sec.",
        "[exhales] Évidemment. Je ping ton agent.",
      ],
    },
    es: {
      rude: ["Aguanta, pregunto al cerebro grande. No te esfumes.", "Bueno, pingeo a tu agente."],
      funny: [
        "[curious] Un toque, despierto al agente de la siesta.",
        "Soborno a Hermes. Ya vuelvo.",
      ],
      kind: ["Dame un momento, le pregunto a tu agente.", "Un segundo, checo con el agente."],
      sarcastic: [
        "[sarcastic] Ah, un trabajo para el agente. Qué novedad.",
        "Consulto al interno sobrecualificado. Aguanta.",
      ],
      grumpy: [
        "[sighs] Bueno. Pregunto al agente. Un toque.",
        "[exhales] Claro. Pingeo a tu agente.",
      ],
    },
  } as const);
  const pool = lines[tone];
  return pool[Math.floor(Math.random() * pool.length)]!;
}
