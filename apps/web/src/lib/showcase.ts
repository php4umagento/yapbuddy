import type { Locale } from "@yapbuddy/i18n";

export const cast = ["cat", "fox", "dog", "panda", "caveman"] as const;
export type Buddy = (typeof cast)[number];

export function selectedBuddy(value: string | null) {
  return cast.find((animal) => animal === value);
}

export const demoLanguage = { en: "en-GB", pl: "pl", fr: "fr", es: "es-MX", hi: "hi" } as const;
export const demoGender = (animal: Buddy) => (animal === "panda" ? "female" : "male");

type Copy = {
  title: string;
  attitude: string;
  pick: string;
  intro: string;
  invite: string;
  get: string;
  free: string;
  next: string;
  sound: string;
  close: string;
  error: string;
  plan: string;
  chosen: string;
};

export const showcase: Record<Locale, Copy> = {
  en: {
    title: "Five faces.",
    attitude: "Five attitudes.",
    pick: "Pick your buddy.",
    intro: "Talk to your AI buddy in your browser or on a pocket-sized Stick.",
    invite: "Go on. Ask me something.",
    get: "Get YapBuddy for $15/month",
    free: "Prefer to self-host? It’s free.",
    next: "Continue with",
    sound: "Sound",
    close: "Close",
    error: "Audio unavailable. Tap to retry.",
    plan: "300 turns per billing month · 80 per day · Hardware sold separately",
    chosen: "Your pick",
  },
  pl: {
    title: "Pięć twarzy.",
    attitude: "Pięć charakterów.",
    pick: "Wybierz kumpla.",
    intro: "Rozmawiaj z kumplem AI w przeglądarce lub na kieszonkowym Sticku.",
    invite: "No dalej, zapytaj o coś.",
    get: "Kup YapBuddy za 15 USD miesięcznie",
    free: "Własny serwer? Za darmo.",
    next: "Dalej",
    sound: "Dźwięk",
    close: "Zamknij",
    error: "Brak dźwięku. Spróbuj ponownie.",
    plan: "300 wypowiedzi miesięcznie · 80 dziennie · Sprzęt osobno",
    chosen: "Twój wybór",
  },
  fr: {
    title: "Cinq têtes.",
    attitude: "Cinq caractères.",
    pick: "Choisis ton ami.",
    intro: "Discute avec ton compagnon IA dans ton navigateur ou sur un Stick de poche.",
    invite: "Vas-y, pose ta question.",
    get: "YapBuddy à 15 $US par mois",
    free: "L’auto-hébergement est gratuit.",
    next: "Continuer avec",
    sound: "Son",
    close: "Fermer",
    error: "Audio indisponible. Réessaie.",
    plan: "300 tours par mois · 80 par jour · Matériel vendu séparément",
    chosen: "Ton choix",
  },
  es: {
    title: "Cinco caras.",
    attitude: "Cinco actitudes.",
    pick: "Elige a tu amigo.",
    intro: "Habla con tu compañero de IA en el navegador o en un Stick de bolsillo.",
    invite: "Venga, pregúntame algo.",
    get: "YapBuddy por 15 USD al mes",
    free: "En tu propio servidor es gratis.",
    next: "Continuar con",
    sound: "Sonido",
    close: "Cerrar",
    error: "Sin audio. Vuelve a intentarlo.",
    plan: "300 turnos por mes · 80 al día · Dispositivo por separado",
    chosen: "Tu elección",
  },
  hi: {
    title: "पाँच चेहरे।",
    attitude: "पाँच अंदाज़।",
    pick: "अपना साथी चुनो।",
    intro: "अपने AI दोस्त से ब्राउज़र में या जेब में रखी स्टिक पर बात करो।",
    invite: "चलो, कुछ पूछो।",
    get: "YapBuddy लो सिर्फ़ $15 प्रति माह में",
    free: "खुद होस्ट करना मुफ़्त है।",
    next: "आगे बढ़ें",
    sound: "आवाज़",
    close: "बंद करें",
    error: "ऑडियो नहीं चला। फिर कोशिश करें।",
    plan: "हर महीने में 300 बार · दिन में 80 बार · डिवाइस अलग से",
    chosen: "तुम्हारी पसंद",
  },
};
