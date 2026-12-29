import type { Persona, SpeakingLanguage, UiLocale } from "@yapbuddy/protocol";
import { uiLocaleFromSpeaking } from "@yapbuddy/protocol";
import { fetchWeather } from "../plugins/weather.js";
import { cleanNewsTitleForSpeech, serperNews } from "../plugins/webSearch.js";
import { parseBriefFacts } from "../services/memoryFacts.js";
import { pickSpeak, speakLang } from "../voice/speakLang.js";
import { proactiveLine } from "./proactive.js";

/** Spoken daily brief: weather (if city) → news headline → tone check-in. */
export async function buildDailyBrief(opts: {
  persona: Persona;
  /** Cross-session memory_brief — used to personalize check-ins / weather openers. */
  memoryBrief?: string;
  serperApiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ text: string; kind: "weather" | "news" | "checkin" }> {
  const lang = speakLang(opts.persona.speakingLanguage);
  const city = (opts.persona.homeCity ?? "").trim();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const name = parseBriefFacts(opts.memoryBrief ?? "").name?.trim();

  if (city) {
    const wx = await weatherSpokenLine(city, lang, fetchImpl, name);
    if (wx) return { text: wx, kind: "weather" };
  }

  if (opts.serperApiKey && opts.persona.webSearchEnabled !== false) {
    const news = await newsSpokenLine(opts.serperApiKey, opts.persona, name);
    if (news) return { text: news, kind: "news" };
  }

  return { text: proactiveLine(opts.persona, name), kind: "checkin" };
}

async function weatherSpokenLine(
  city: string,
  lang: SpeakingLanguage,
  fetchImpl: typeof fetch,
  userName?: string,
): Promise<string | null> {
  const raw = await fetchWeather({ place: city }, lang, fetchImpl);
  if (/unavailable|No place|No place given/i.test(raw)) return null;

  // Parse the "now:" line from fetchWeather's LLM-oriented blob.
  const nowLine = raw.split("\n").find((l) => /^now:/i.test(l.trim()));
  const tomorrow = raw.split("\n").find((l) => /^tomorrow:/i.test(l.trim()));
  if (!nowLine) return null;

  const now = nowLine.replace(/^now:\s*/i, "").trim();
  // now: clear, 12 C, wind 8 km/h
  const m = now.match(/^([^,]+),\s*(-?\d+)\s*C/i);
  const cond = m?.[1]?.trim() ?? now;
  const temp = m?.[2];
  const placeMatch = raw.match(/^Weather for ([^(]+)/i);
  const place = placeMatch?.[1]?.trim() || city;

  const t =
    temp != null
      ? pickSpeak(lang, {
          en: ` ${temp} degrees`,
          pl: ` ${temp} stopni`,
          fr: ` ${temp} degrés`,
          es: ` ${temp} grados`,
        })
      : "";
  const tip = pickSpeak(lang, {
    en: tomorrowHintEn(tomorrow),
    pl: tomorrowHintPl(tomorrow),
    fr: tomorrowHintFr(tomorrow),
    es: tomorrowHintEs(tomorrow),
  });
  const hi = userName
    ? pickSpeak(lang, {
        en: `Hey ${userName}, `,
        pl: `Hej ${userName}, `,
        fr: `Salut ${userName}, `,
        es: `Ey ${userName}, `,
      })
    : "";

  return pickSpeak(lang, {
    en: `${hi}Weather in ${place}: ${cond} right now${t}.${tip}`,
    pl: `${hi}Pogoda w ${place}: teraz ${plCond(cond)}${t}.${tip}`,
    fr: `${hi}Météo à ${place}: ${frCond(cond)} maintenant${t}.${tip}`,
    es: `${hi}Clima en ${place}: ahora ${esCond(cond)}${t}.${tip}`,
  });
}

function tomorrowHintEn(line: string | undefined): string {
  if (!line) return "";
  const body = line.replace(/^tomorrow:\s*/i, "");
  const m = body.match(/^([^,]+),\s*(-?\d+)\s+to\s+(-?\d+)/i);
  if (!m) return "";
  return ` Tomorrow looks ${m[1]}, about ${m[2]} to ${m[3]}.`;
}

function tomorrowHintPl(line: string | undefined): string {
  if (!line) return "";
  const body = line.replace(/^tomorrow:\s*/i, "");
  const m = body.match(/^([^,]+),\s*(-?\d+)\s+to\s+(-?\d+)/i);
  if (!m) return "";
  return ` Jutro ${plCond(m[1]!)}, około ${m[2]} do ${m[3]}.`;
}

function tomorrowHintFr(line: string | undefined): string {
  if (!line) return "";
  const body = line.replace(/^tomorrow:\s*/i, "");
  const m = body.match(/^([^,]+),\s*(-?\d+)\s+to\s+(-?\d+)/i);
  if (!m) return "";
  return ` Demain ${frCond(m[1]!)}, environ ${m[2]} à ${m[3]}.`;
}

function tomorrowHintEs(line: string | undefined): string {
  if (!line) return "";
  const body = line.replace(/^tomorrow:\s*/i, "");
  const m = body.match(/^([^,]+),\s*(-?\d+)\s+to\s+(-?\d+)/i);
  if (!m) return "";
  return ` Mañana ${esCond(m[1]!)}, unos ${m[2]} a ${m[3]}.`;
}

function plCond(en: string): string {
  const map: Record<string, string> = {
    clear: "bezchmurnie",
    "partly cloudy": "częściowe zachmurzenie",
    overcast: "pochmurno",
    fog: "mgła",
    drizzle: "mżawka",
    rain: "deszcz",
    snow: "śnieg",
    "rain showers": "przelotny deszcz",
    "snow showers": "przelotny śnieg",
    thunderstorm: "burza",
  };
  return map[en] ?? en;
}

function frCond(en: string): string {
  const map: Record<string, string> = {
    clear: "dégagé",
    "partly cloudy": "partiellement nuageux",
    overcast: "couvert",
    fog: "brouillard",
    drizzle: "bruine",
    rain: "pluie",
    snow: "neige",
    "rain showers": "averses",
    "snow showers": "averses de neige",
    thunderstorm: "orage",
  };
  return map[en] ?? en;
}

function esCond(en: string): string {
  const map: Record<string, string> = {
    clear: "despejado",
    "partly cloudy": "parcialmente nublado",
    overcast: "nublado",
    fog: "niebla",
    drizzle: "llovizna",
    rain: "lluvia",
    snow: "nieve",
    "rain showers": "chubascos",
    "snow showers": "chubascos de nieve",
    thunderstorm: "tormenta",
  };
  return map[en] ?? en;
}

function serperLocale(lang: SpeakingLanguage): { gl?: string; hl?: string } {
  if (lang === "es-MX") return { gl: "mx", hl: "es" };
  if (lang === "en-CA") return { gl: "ca", hl: "en" };
  if (lang === "fr-CA") return { gl: "ca", hl: "fr" };
  if (lang === "hi") return { gl: "in", hl: "hi" };
  const ui: UiLocale = uiLocaleFromSpeaking(lang);
  if (ui === "pl") return { gl: "pl", hl: "pl" };
  if (ui === "fr") return { gl: "fr", hl: "fr" };
  return {};
}

async function newsSpokenLine(
  apiKey: string,
  persona: Persona,
  userName?: string,
): Promise<string | null> {
  const lang = speakLang(persona.speakingLanguage);
  try {
    const q =
      lang === "en-CA"
        ? "top news Canada today"
        : lang === "fr-CA"
          ? "actualités Canada aujourd'hui"
          : lang === "hi"
            ? "आज भारत समाचार"
            : pickSpeak(lang, {
                    en: "top news today",
                    pl: "wiadomości Polska dzisiaj",
                    fr: "actualités France aujourd'hui",
                    es: "noticias México hoy",
                  });
    // News endpoint only — mixed web search was reading SEO titles / Answer boxes aloud.
    const hits = await serperNews(apiKey, q, serperLocale(lang));
    const pick = hits.find((h) => {
      const t = cleanNewsTitleForSpeech(h.title);
      return t.length >= 18 && !/^answer$/i.test(t);
    });
    if (!pick) return null;
    const short = cleanNewsTitleForSpeech(pick.title);
    const hi = userName
      ? pickSpeak(lang, {
          en: `Hey ${userName}. `,
          pl: `Hej ${userName}. `,
          fr: `Salut ${userName}. `,
          es: `Ey ${userName}. `,
          hi: `${userName}, `,
        })
      : "";
    return `${hi}${newsFrame(persona, short)}`;
  } catch (err) {
    console.warn(JSON.stringify({ msg: "daily_brief_news_failed", error: String(err) }));
    return null;
  }
}

/** Tone-aware spoken frame — never the stiff “Quick news:” bulletin. */
function newsFrame(persona: Persona, headline: string): string {
  const lang = speakLang(persona.speakingLanguage);
  const tone = persona.tone;
  const animal = persona.animal;

  if (animal === "caveman") {
    return pickSpeak(lang, {
      en: `Big news. ${headline}.`,
      pl: `Wielkie wieści. ${headline}.`,
      fr: `Grande nouvelle. ${headline}.`,
      es: `Gran noticia. ${headline}.`,
      hi: `बड़ी खबर। ${headline}।`,
    });
  }

  if (tone === "rude") {
    return pickSpeak(lang, {
      en: `Heard this: ${headline}.`,
      pl: `Słyszałem: ${headline}.`,
      fr: `J'ai entendu ça : ${headline}.`,
      es: `Oí esto: ${headline}.`,
      hi: `सुना ये: ${headline}।`,
    });
  }
  if (tone === "sarcastic") {
    return pickSpeak(lang, {
      en: `Apparently: ${headline}.`,
      pl: `Podobno: ${headline}.`,
      fr: `Apparemment : ${headline}.`,
      es: `Al parecer: ${headline}.`,
      hi: `कथित तौर पर: ${headline}।`,
    });
  }
  if (tone === "kind") {
    return pickSpeak(lang, {
      en: `One story catching my eye: ${headline}.`,
      pl: `Jedna wieść na dziś: ${headline}.`,
      fr: `Une info qui m'a accroché : ${headline}.`,
      es: `Una nota que me llamó: ${headline}.`,
      hi: `एक खबर जो ध्यान खींची: ${headline}।`,
    });
  }
  if (tone === "grumpy") {
    return pickSpeak(lang, {
      en: `[sighs] Fine, ${headline}.`,
      pl: `[sighs] No dobra, ${headline}.`,
      fr: `[sighs] Bon, ${headline}.`,
      es: `[sighs] Bueno, ${headline}.`,
      hi: `[sighs] ठीक, ${headline}।`,
    });
  }
  // funny (default)
  return pickSpeak(lang, {
    en: `In the news: ${headline}.`,
    pl: `W wiadomościach: ${headline}.`,
    fr: `Dans l'actu : ${headline}.`,
    es: `En las noticias: ${headline}.`,
    hi: `खबरों में: ${headline}।`,
  });
}
