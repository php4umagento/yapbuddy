import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

/** No user speech for this long → eligible for a daily check-in. */
export const PROACTIVE_IDLE_MS = 2 * 60 * 60 * 1000;
/** Min gap between daily check-ins (spaces ~2/day). */
export const PROACTIVE_MIN_GAP_MS = 8 * 60 * 60 * 1000;
/**
 * After a Stick reply, if the human stays quiet this long, speak one unbilled
 * follow-up nudge (was 30s — too chatty; 15 min keeps presence without nagging).
 */
export const FOLLOW_UP_DELAY_MS = 15 * 60 * 1000;

export function utcDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

/** Quiet hours are wall-clock times in the buddy's timezone, not the server's. */
export function isQuietHours(persona: Persona, now = new Date()): boolean {
  const { start, end, tz } = persona.quietHours;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const mins = minutesInZone(now, tz);
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  if (s === e) return false;
  if (s < e) return mins >= s && mins < e;
  return mins >= s || mins < e;
}

function minutesInZone(now: Date, timeZone: string): number {
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  } catch {
    hm = now.toISOString().slice(11, 16); // unknown zone → UTC
  }
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

export function shouldSendProactive(opts: {
  persona: Persona;
  sentToday: number;
  now?: Date;
  /** Last user memory turn; null = never talked. */
  lastUserAt?: Date | null;
  lastProactiveAt?: Date | null;
  /** Require online session (scheduler always true when it has sessions). */
  online?: boolean;
}): boolean {
  const now = opts.now ?? new Date();
  if (opts.persona.proactivePerDay <= 0) return false;
  if (opts.sentToday >= opts.persona.proactivePerDay) return false;
  if (isQuietHours(opts.persona, now)) return false;
  if (opts.online === false) return false;

  if (opts.lastUserAt) {
    if (now.getTime() - opts.lastUserAt.getTime() < PROACTIVE_IDLE_MS) return false;
  }
  if (opts.lastProactiveAt) {
    if (now.getTime() - opts.lastProactiveAt.getTime() < PROACTIVE_MIN_GAP_MS) return false;
  }
  return true;
}

/** One-shot idle nudge after a quiet gap on a live Stick session. */
export function followUpLine(persona: Persona): string {
  const lang = speakLang(persona.speakingLanguage);
  const byTone: Record<
    Persona["tone"],
    { en: string[]; pl: string[]; fr: string[]; es: string[] }
  > = {
    rude: {
      en: ["Hello? Still there, or did I win?", "Fine, ghost me. Or ask me something."],
      pl: ["Halo? Jesteś, czy ja wygrałem?", "No spoko, znikaj. Albo o coś spytaj."],
      fr: ["Allô ? T'es là, ou j'ai gagné ?", "OK, ignore-moi. Ou demande-moi quelque chose."],
      es: ["¿Hola? ¿Sigues ahí, o gané yo?", "Bien, ignórame. O pregúntame algo."],
    },
    funny: {
      en: [
        "Okay but wait, what else is on your mind?",
        "I can keep talking to myself, or you can ask me something fun.",
      ],
      pl: [
        "Dobra, ale czekaj, o czym jeszcze myślisz?",
        "Mogę gadać sam ze sobą, albo spytaj mnie o coś zabawnego.",
      ],
      fr: [
        "Attends, tu penses à quoi d'autre ?",
        "Je peux parler tout seul, ou tu me poses une question fun.",
      ],
      es: [
        "Espera, ¿en qué más piensas?",
        "Puedo hablar solo, o me preguntas algo divertido.",
      ],
    },
    kind: {
      en: ["I'm still here if you want to keep chatting.", "Anything else you'd like to talk about?"],
      pl: ["Nadal tu jestem, jak chcesz pogadać dalej.", "Chcesz o czymś jeszcze pogadać?"],
      fr: ["Je suis toujours là si tu veux continuer.", "Tu veux parler d'autre chose ?"],
      es: ["Sigo aquí si quieres seguir charlando.", "¿Quieres hablar de algo más?"],
    },
    sarcastic: {
      en: [
        "Wow, silence. Want to ask me something, or is this our vibe now?",
        "I'll just sit here. Or you could, you know, talk.",
      ],
      pl: [
        "Wow, cisza. Spytasz o coś, czy już tak zostaje?",
        "Posiedzę. Albo, wiesz, możesz coś powiedzieć.",
      ],
      fr: [
        "Wow, le silence. Tu me demandes quelque chose, ou c'est notre vibe ?",
        "Je reste là. Ou tu pourrais, tu sais, parler.",
      ],
      es: [
        "Vaya, silencio. ¿Me preguntas algo, o ya es nuestro vibe?",
        "Me quedo aquí. O podrías, ya sabes, hablar.",
      ],
    },
    grumpy: {
      en: ["[sighs] Still waiting. Ask me something already.", "Fine. I'm here. Talk or don't."],
      pl: ["[sighs] Nadal czekam. Spytaj w końcu o coś.", "No dobra. Jestem. Gadaj albo nie."],
      fr: ["[sighs] J'attends encore. Demande-moi quelque chose.", "Bon. Je suis là. Parle ou pas."],
      es: ["[sighs] Sigo esperando. Pregúntame algo ya.", "Bueno. Estoy aquí. Habla o no."],
    },
  };
  const pool = pickSpeak(lang, byTone[persona.tone]);
  return pool[Math.floor(Math.random() * pool.length)]!;
}

export function proactiveLine(persona: Persona, userName?: string): string {
  const lang = speakLang(persona.speakingLanguage);
  const name = (userName ?? "").trim();
  const byTone: Record<
    Persona["tone"],
    { en: string[]; pl: string[]; fr: string[]; es: string[] }
  > = {
    rude: {
      en: name
        ? [`Still alive, ${name}? Impressive.`, `Don't ignore me, ${name}.`]
        : ["Still alive? Impressive.", "Don't ignore me."],
      pl: name
        ? [`Jeszcze żyjesz, ${name}? Imponujące.`, `Nie ignoruj mnie, ${name}.`]
        : ["Jeszcze żyjesz? Imponujące.", "Nie ignoruj mnie."],
      fr: name
        ? [`Toujours vivant, ${name} ? Impressionnant.`, `Ne m'ignore pas, ${name}.`]
        : ["Toujours vivant ? Impressionnant.", "Ne m'ignore pas."],
      es: name
        ? [`¿Sigues vivo, ${name}? Impresionante.`, `No me ignores, ${name}.`]
        : ["¿Sigues vivo? Impresionante.", "No me ignores."],
    },
    funny: {
      en: name
        ? [
            `Knock knock, ${name}. Who's there? Your buddy.`,
            `${name}, I'd tell an anti-gravity joke, but you'd never put me down.`,
          ]
        : [
            "Knock knock. Who's there? Your buddy.",
            "I'd tell an anti-gravity joke, but you'd never put me down.",
          ],
      pl: name
        ? [
            `Puk puk, ${name}. Kto tam? Twój buddy.`,
            `${name}, opowiedziałbym o antygrawitacji, ale nie odłożysz mnie.`,
          ]
        : [
            "Puk puk. Kto tam? Twój buddy.",
            "Opowiedziałbym o antygrawitacji, ale nie odłożysz mnie.",
          ],
      fr: name
        ? [
            `Toc toc, ${name}. Qui est là ? Ton buddy.`,
            `${name}, blague anti-gravité, mais tu ne me poserais plus.`,
          ]
        : [
            "Toc toc. Qui est là ? Ton buddy.",
            "Blague anti-gravité, mais tu ne me poserais plus.",
          ],
      es: name
        ? [
            `Toc toc, ${name}. ¿Quién es? Tu buddy.`,
            `${name}, chiste de antigravedad, pero no me soltarías.`,
          ]
        : [
            "Toc toc. ¿Quién es? Tu buddy.",
            "Chiste de antigravedad, pero no me soltarías.",
          ],
    },
    kind: {
      en: name
        ? [`Just checking in, ${name}. Hope you're well.`, `Thinking of you, ${name}.`]
        : ["Just checking in. Hope you're well.", "Thinking of you."],
      pl: name
        ? [`Tylko sprawdzam jak tam, ${name}. Trzymaj się.`, `Myślę o tobie, ${name}.`]
        : ["Tylko sprawdzam jak tam. Trzymaj się.", "Myślę o tobie."],
      fr: name
        ? [`Je prends des nouvelles, ${name}. J'espère que ça va.`, `Je pense à toi, ${name}.`]
        : ["Je prends des nouvelles. J'espère que ça va.", "Je pense à toi."],
      es: name
        ? [`Solo pasaba a ver cómo estás, ${name}.`, `Pensando en ti, ${name}.`]
        : ["Solo pasaba a ver cómo estás.", "Pensando en ti."],
    },
    sarcastic: {
      en: name
        ? [`Oh look, ${name} still exists.`, `Miss me, ${name}? Of course you did.`]
        : ["Oh look, you still exist.", "Miss me? Of course you did."],
      pl: name
        ? [`O, ${name} nadal istniejesz.`, `Tęskniłeś, ${name}? Jasne, że tak.`]
        : ["O, nadal istniejesz.", "Tęskniłeś? Jasne, że tak."],
      fr: name
        ? [`Oh, ${name}, tu existes encore.`, `Tu m'as manqué, ${name} ? Bien sûr.`]
        : ["Oh, tu existes encore.", "Tu m'as manqué ? Bien sûr."],
      es: name
        ? [`Mira, ${name} todavía existe.`, `¿Me extrañaste, ${name}? Claro que sí.`]
        : ["Mira, todavía existes.", "¿Me extrañaste? Claro que sí."],
    },
    grumpy: {
      en: name
        ? [`[sighs] Still here, ${name}.`, `Fine, ${name}. Checking in.`]
        : ["[sighs] Still here.", "Fine. Checking in."],
      pl: name
        ? [`[sighs] Nadal tu jestem, ${name}.`, `No dobra, ${name}. Zaglądam.`]
        : ["[sighs] Nadal tu jestem.", "No dobra. Zaglądam."],
      fr: name
        ? [`[sighs] Toujours là, ${name}.`, `Bon, ${name}. Je passe.`]
        : ["[sighs] Toujours là.", "Bon. Je passe."],
      es: name
        ? [`[sighs] Sigo aquí, ${name}.`, `Bueno, ${name}. Paso a ver.`]
        : ["[sighs] Sigo aquí.", "Bueno. Paso a ver."],
    },
  };
  const pool = pickSpeak(lang, byTone[persona.tone]);
  return pool[Math.floor(Math.random() * pool.length)]!;
}