/**
 * Cheap heuristic: only expose web_search when the utterance looks factual / time-sensitive.
 * Banter and persona chat stay on the single-call (fast) path.
 */

import {
  isFrench,
  isHindi,
  isMexicanSpanish,
  isPolish,
  speakLang,
} from "./speakLang.js";

/** Live / factual cues — avoid bare “today/tomorrow” (those false-trigger Serper on chitchat). */
const EN_FACT =
  /\b(latest|breaking|news|headline|headlines|score|scores|result|results|winner|won|election|price|cost|stock|weather|forecast|temperature|happened|release|released|ceo|president|prime minister|standings|fixture|fixtures|match|playing|play against|opponent|vs|versus|how far|distance|exchange rate)\b/i;

const PL_FACT =
  /(?<!\p{L})(najnowsz|aktualn|wiadomoś|newsy|wynik|mecz|lig[aię](?!\p{L})|cen[ayę](?!\p{L})|kurs|pogod|prognoz|temperatur|wybor|prezydent|premier|co zaszło|co się stało|wydarzy|jak daleko|odległość|ile (?:to )?km|ile mil)/iu;

const FR_FACT =
  /(?<!\p{L})(dernières?|actu|actualité|nouvelles?|score|résultat|gagnant|élection|prix|cours|météo|prévisions?|température|président|premier ministre|match|contre|à quelle distance|combien (?:de )?(?:km|kilomètres)|taux de change)\b/iu;

const ES_FACT =
  /(?<!\p{L})(últim[oa]s?|noticias?|titulares?|marcador|resultado|ganó|elección|precio|bolsa|clima|tiempo|pronóstico|temperatura|pasó|lanzamiento|presidente|partido|contra|versus|qué tan lejos|a qué distancia|cuántos (?:km|kilómetros)|tipo de cambio)\b/iu;

const HI_FACT =
  /(खबर|समाचार|ताज़ा|मौसम|तापमान|स्कोर|मैच|नतीजा|परिणाम|चुनाव|शेयर|कीमत|प्रधानमंत्री|क्या हुआ|कितनी दूर|दूरी|किमी|विनिमय दर)/u;

const EXPLICIT =
  /(?<!\p{L})(?:search|google|look up|look it up|look this up|find out|check online|check(?:\s+on)?(?:\s+the)?\s+internet|check(?:\s+the)?\s+web|go(?:\s+on|\s+to)(?:\s+the)?\s+internet|go online|(?:on|to|from|via)\s+the\s+internet|what does the internet|look(?:\s+\w+)?\s+up\s+online|look online|find online|verify(?:\s+\w+)?\s+online|browse(?:\s+the)?\s+(?:web|internet)|from\s+the\s+(?:web|net)|(?:on|from)\s+the\s+net|sprawdź|wyszukaj|wygoogl\p{L}*|poszukaj(?:\s+w\s+internecie|\s+online)|(?:w|na) internecie|w sieci|zerknij w (?:internecie|internet|sieci)|sprawdź(?:\s+to)?(?:\s+w)?(?:\s+internecie|\s+sieci|\s+online)|cherche|recherch|google[-\s]?le|sur internet|en ligne|va(?:s)? sur internet|regarde(?:\s+(?:ça|ceci))?\s+en ligne|vérifie(?:\s+(?:ça|ceci))?\s+en ligne|navigue sur (?:le )?(?:web|internet)|busca|búscale|checa en (?:línea|internet)|averigua|en (?:línea|internet)|busca(?:\s+(?:eso|esto))?\s+en (?:línea|internet)|mira(?:\s+(?:eso|esto))?\s+en (?:línea|internet)|verifica(?:\s+(?:eso|esto))?\s+en (?:línea|internet)|navega(?:\s+por)?\s+(?:la )?(?:web|internet)|खोज|गूगल|ऑनलाइन|इंटरनेट पर|वेब पर)/iu;

/** Follow-ups after a search turn (desk logs: "Zobacz może samolotem.", "Coś więcej o…"). */
const SEARCH_FOLLOW_UP =
  /(?<!\p{L})(więcej|coś więcej|a co\b|a jak\b|a może|tell me more|more about|what about|how (?:long|much)|ile (?:trwa|kosztuje)|samolotem|pociągiem|autem|busem|by plane|by (?:train|car|bus)|and (?:by|via))\b/iu;

/** Meta complaints — not a reason to hit Serper even after a search turn. */
const META_COMPLAINT =
  /(?<!\p{L})(nie wiesz|nie masz racji|bredzisz|gadasz|you're wrong|you don't know|that'?s wrong|bullshit)\b/iu;

const CHITCHAT =
  /(?<!\p{L})(tell me a joke|sing(?:\s+me)?(?:\s+a\s+song)?|sing something|say something nice|who are you|what can you do|what(?:'s| is) new|recent (?:changes|updates)|changelog|yap\s*buddy|how are you|knock knock|see you|good (?:morning|night|evening)|thanks|thank you|kim (ty )?jesteś|co (ty )?umiesz|co nowego|powiedz coś miłego|opowiedz żart|zaśpiewaj|jak się masz|co robisz|raconte une blague|chante|quoi de neuf|qui es[- ]tu|ça va|merci|bonne (?:nuit|journée)|cuéntame un chiste|canta|qué hay de nuevo|quién eres|cómo estás|qué puedes|gracias|buenas (?:noches|tardes)|कौन हो|कैसे हो|शुक्रिया|चुटकुला|गाओ)/iu;

/** Persona / Stick-life asks — never Serper, even as a short turn after a search. */
const PERSONA_LIFE =
  /(?<!\p{L})(favou?rite|hobby|where do you (?:live|sleep)|where (?:are you|do you) (?:from|live|sleep)|what do you (?:eat|drink|like|drive)|do you (?:eat|drink|like|prefer|sleep|live)|your (?:food|drink|movie|colou?r|car|hobby|home)|lubisz|ulubion\p{L}*|gdzie (?:mieszk|śpisz|żyjesz)|co (?:jesz|pijesz)|jaki (?:masz )?(?:samochód|kolor|film)|czym jeździsz|dónde (?:vives|duermes)|qué te gusta|tu (?:comida|película|color|coche|hobby)|où (?:vis|dors)-tu|ton (?:plat|film|hobby|couleur|voiture)|पसंद|शौक|कहाँ रहते)/iu;

/** Clock / calendar — answered from `nowContextLine`, not Serper. */
const CLOCK_ASK =
  /(?<!\p{L})(what(?:'?s| is)? the (?:time|date|day)|what (?:time|day|date) is it|which day|która godzina|jaki (?:jest )?(?:dziś )?dzień|jaka (?:jest )?data|quelle heure|quel jour|quelle date|qué hora|qué día|qué fecha|कितने बजे|क्या तारीख)/iu;

const OWN_BATTERY =
  /(?<!\p{L})(your battery|battery level|battery (do|have) you|(masz|twoj\p{L}*|poziom|stan) bateri\p{L}*|ile (teraz )?(masz )?bateri\p{L}*|ta batterie|niveau de batterie|tu batería|nivel de batería|बैटरी)/iu;

const WEATHER =
  /(?<!\p{L})(weather|forecast|temperature|rain(ing|y)?(?!\p{L})|snow(ing|y)?(?!\p{L})|pogod|prognoz|temperatur|deszcz|śnieg|météo|prévisions?|pluie|neige|clima|pronóstico|lluvia|nieve|मौसम|बारिश|बर्फ)/iu;

/** Personal ledger — water / calories / spend / custom short-term logs. */
const LEDGER =
  /(?<!\p{L})(ledgers?|rejestr|calor(?:ie)?s?|kcal|water(?:\s+intake)?|hydrat|drank|drink(?:ing)?|ml\b|litres?|liters?|spend(?:ing)?|spent|expense|budget|log(?:ged)?|track(?:ed|ing)?|how much (?:water|did i|have i)|ile (?:wody|kalor|wyd|wypi)|wypi[łl]|kalor(?:ie|ii)|wydatk|wyda[łl]|eau|calories?|dépens|combien d[' ]eau|cuánt[ao]s? (?:calorías|agua)|gast[eé]|beb[íi]|कैलोरी|पानी|खर्च)/iu;

const ASKED_PLACE =
  /(?<!\p{L})(city|country|town|place|location|miast\p{L}*|kraj\p{L}*|miejsc\p{L}*|ville|pays|endroit|ciudad|país|lugar|शहर|जगह)/iu;

export function isWeatherTurn(text: string, history: Array<{ role: string; content: string }>): boolean {
  if (WEATHER.test(text)) return true;
  if (text.trim().split(/\s+/).length > 4) return false;
  const last = history.at(-1);
  if (last?.role !== "assistant" || !last.content.includes("?") || !ASKED_PLACE.test(last.content)) {
    return false;
  }
  const prevUser = history.filter((m) => m.role === "user").at(-1);
  return prevUser !== undefined && WEATHER.test(prevUser.content);
}

export function isLedgerTurn(text: string, _history: Array<{ role: string; content: string }> = []): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 3) return false;
  if (CHITCHAT.test(t) || PERSONA_LIFE.test(t) || CLOCK_ASK.test(t)) return false;
  return LEDGER.test(t);
}

function utteranceNeedsWebSearch(text: string, lang: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 3) return false;
  if (CHITCHAT.test(t)) return false;
  if (PERSONA_LIFE.test(t)) return false;
  if (CLOCK_ASK.test(t)) return false;
  if (EXPLICIT.test(t)) return true;
  if (OWN_BATTERY.test(t)) return false;
  if (/\b(Open-Meteo|weather facts|Pogoda \(fakty\)|météo \(faits\)|Clima \(hechos\))\b/i.test(t)) {
    return false;
  }
  const s = speakLang(lang);
  if (isPolish(s)) return PL_FACT.test(t) || EN_FACT.test(t);
  if (isFrench(s)) return FR_FACT.test(t) || EN_FACT.test(t);
  if (isMexicanSpanish(s)) return ES_FACT.test(t) || EN_FACT.test(t);
  if (isHindi(s)) return HI_FACT.test(t) || EN_FACT.test(t);
  return EN_FACT.test(t);
}

/**
 * @param history prior turns — used so short follow-ups after a search still open Serper
 *   (otherwise the model is told it has no live data and claims it cannot use the internet).
 */
export function needsWebSearch(
  text: string,
  lang: string = "en-GB",
  history: Array<{ role: string; content: string }> = [],
): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (isLedgerTurn(t, history)) return false;
  if (utteranceNeedsWebSearch(t, lang)) return true;

  const prevUser = history.filter((m) => m.role === "user").at(-1)?.content;
  if (!prevUser || !utteranceNeedsWebSearch(prevUser, lang)) return false;
  if (
    CHITCHAT.test(t) ||
    PERSONA_LIFE.test(t) ||
    CLOCK_ASK.test(t) ||
    OWN_BATTERY.test(t) ||
    META_COMPLAINT.test(t)
  ) {
    return false;
  }

  // Continue prior internet ask only when this turn looks like a topical follow-up
  // (not every short unrelated question — that was forcing Serper after search turns).
  if (SEARCH_FOLLOW_UP.test(t)) return true;
  return false;
}
