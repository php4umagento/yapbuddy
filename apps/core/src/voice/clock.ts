/** Wall-clock context for the LLM — models have no live date otherwise. */

import { intlLocale } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "./speakLang.js";

export function nowContextLine(opts: {
  lang: string;
  /** IANA tz from persona quiet hours, e.g. Europe/Warsaw */
  timeZone?: string;
  now?: Date;
}): string {
  const now = opts.now ?? new Date();
  const tz = opts.timeZone && opts.timeZone.trim() ? opts.timeZone.trim() : "UTC";
  const s = speakLang(opts.lang);
  let formatted: string;
  try {
    formatted = new Intl.DateTimeFormat(intlLocale(s), {
      timeZone: tz,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: s === "en-US" || s === "en-CA",
    }).format(now);
  } catch {
    formatted = now.toISOString();
  }
  const iso = now.toISOString();
  return pickSpeak(s, {
    en: `Current server time: ${formatted} (${tz}). ISO UTC: ${iso}. Use this when asked the date, day, or time — do not invent a date from training memory.`,
    pl: `Aktualny czas serwera: ${formatted} (strefa ${tz}). ISO UTC: ${iso}. Używaj tej daty gdy ktoś pyta który jest dzień / data / godzina — nie zgaduj z pamięci treningowej.`,
    fr: `Heure serveur actuelle : ${formatted} (${tz}). ISO UTC : ${iso}. Utilise cette date si on te demande le jour / la date / l'heure — ne l'invente pas.`,
    es: `Hora del servidor: ${formatted} (${tz}). ISO UTC: ${iso}. Usa esta fecha si preguntan día / fecha / hora — no inventes de memoria de entrenamiento.`,
  });
}
