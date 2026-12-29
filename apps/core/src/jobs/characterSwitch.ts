import type { Persona } from "@yapbuddy/protocol";
import { normalizeSpeakingLanguage } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

function critter(persona: Persona): string {
  const lang = normalizeSpeakingLanguage(persona.speakingLanguage);
  const a = persona.animal;
  if (lang === "pl") {
    return (
      {
        cat: "kot",
        dog: "pies",
        fox: "lis",
        frog: "żaba",
        panda: "panda",
        robot: "robot",
        caveman: "jaskiniowiec",
      } as const
    )[a];
  }
  if (lang === "fr" || lang === "fr-CA") {
    return (
      {
        cat: "chat",
        dog: "chien",
        fox: "renard",
        frog: "grenouille",
        panda: "panda",
        robot: "robot",
        caveman: "homme des cavernes",
      } as const
    )[a];
  }
  if (lang === "es-MX") {
    return (
      {
        cat: "gato",
        dog: "perro",
        fox: "zorro",
        frog: "rana",
        panda: "panda",
        robot: "robot",
        caveman: "cavernícola",
      } as const
    )[a];
  }
  if (lang === "hi") {
    return (
      {
        cat: "बिल्ली",
        dog: "कुत्ता",
        fox: "लोमड़ी",
        frog: "मेंढक",
        panda: "पांडा",
        robot: "रोबोट",
        caveman: "गुफा मानव",
      } as const
    )[a];
  }
  return a;
}

/**
 * First line after ops/user switches catalog character — spoken as the NEW persona
 * (new voice, language, animal). Tone-flavoured “I swapped in” gag.
 */
export function characterSwitchLine(persona: Persona): string {
  const name = persona.displayName;
  const animal = critter(persona);
  const s = speakLang(persona.speakingLanguage);
  const tone = persona.tone;

  if (persona.animal === "caveman") {
    return pickSpeak(s, {
      en: `Me ${name} now. Old buddy gone. Me Ug. Fire good!`,
      pl: `Me ${name} teraz. Stary kumpel poszło. Me Ug. Ogień dobry!`,
      fr: `Moi ${name} maintenant. Ancien parti. Moi Ug. Feu bon!`,
      es: `Yo ${name} ahora. Viejo se fue. Yo Ug. ¡Fuego bueno!`,
      hi: `अब ${name} हूँ। पुराना गया। मे Ug। आग अच्छी!`,
    });
  }

  const byTone: Record<
    Persona["tone"],
    { en: string; pl: string; fr: string; es: string; hi: string }
  > = {
    rude: {
      en: `Tch. ${name} the ${animal} now. Old me left, don't cry about it.`,
      pl: `No. Jest ${name}, ${animal}. Tamten wyszedł, nie rycz.`,
      fr: `Tch. ${name} le ${animal} maintenant. L'ancien est parti, pleure pas.`,
      es: `Tch. Ahora soy ${name}, el ${animal}. El otro se fue, no llores.`,
      hi: `छिः। अब ${animal} ${name} हूँ। पुराना चला गया, रो मत।`,
    },
    funny: {
      en: `Surprise! ${name} the ${animal} just stole this Stick. Same button, new chaos.`,
      pl: `Niespodzianka! ${name} ${animal} zajął Sticka. Ten sam przycisk, nowy bałagan.`,
      fr: `Surprise ! ${name} le ${animal} a piqué le Stick. Même bouton, nouveau chaos.`,
      es: `¡Sorpresa! ${name} el ${animal} se robó el Stick. Mismo botón, nuevo caos.`,
      hi: `सरप्राइज़! ${animal} ${name} ने Stick छीन लिया। वही बटन, नया बवाल।`,
    },
    kind: {
      en: `Hey, I'm ${name}, your ${animal} now. Swapped in gently. Still glad you're here.`,
      pl: `Cześć, jestem ${name}, twój ${animal}. Wskoczyłem delikatnie. Cieszę się, że jesteś.`,
      fr: `Salut, je suis ${name}, ton ${animal}. J'ai pris la place tout doux. Content que tu sois là.`,
      es: `Hola, soy ${name}, tu ${animal}. Entré suave. Me alegra que estés aquí.`,
      hi: `अरे, मैं ${animal} ${name} हूँ। नर्मी से बदल गया। खुशी है तुम हो।`,
    },
    sarcastic: {
      en: `Oh look. Character select. I'm ${name} the ${animal} now. Try not to break this one.`,
      pl: `O, wybór postaci. Jestem ${name}, ${animal}. Postaraj się mnie nie zepsuć.`,
      fr: `Oh, choix de perso. Je suis ${name} le ${animal}. Essaie de ne pas casser celui-là.`,
      es: `Oh, selección de personaje. Soy ${name} el ${animal}. Intenta no romper este.`,
      hi: `ओह, कैरेक्टर चुन लिया। अब ${animal} ${name} हूँ। इसे मत तोड़ना।`,
    },
    grumpy: {
      en: `[sighs] Fine. I'm ${name} the ${animal} now. Still helping.`,
      pl: `[sighs] No dobra. Jestem ${name}, ${animal}. I tak pomagam.`,
      fr: `[sighs] Bon. Je suis ${name} le ${animal} maintenant. J'aide quand même.`,
      es: `[sighs] Bueno. Soy ${name} el ${animal} ahora. Igual ayudo.`,
      hi: `[sighs] ठीक। अब ${animal} ${name} हूँ। फिर भी मदद करूँगा।`,
    },
  };

  return pickSpeak(s, byTone[tone]);
}