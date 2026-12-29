/**
 * Expand compact units so ElevenLabs / OpenAI TTS say real words
 * ("300km" → "300 kilometers", "13C" → "13 degrees Celsius").
 */

import {
  isFrench,
  isHindi,
  isMexicanSpanish,
  isPolish,
  speakLang,
} from "./speakLang.js";

type UnitWords = { one: string; few: string; many: string };

function plForm(n: number, u: UnitWords): string {
  const abs = Math.abs(Math.trunc(n));
  if (abs === 1) return u.one;
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return u.few;
  return u.many;
}

function enForm(n: number, singular: string, plural: string): string {
  return Math.abs(n) === 1 ? singular : plural;
}

function frForm(n: number, singular: string, plural: string): string {
  return Math.abs(n) === 1 ? singular : plural;
}

function esForm(n: number, singular: string, plural: string): string {
  return Math.abs(n) === 1 ? singular : plural;
}

function parseNum(raw: string): number {
  return Number(raw.replace(",", "."));
}

/** Rewrite compact measure tokens for speech. Safe to run before captions or TTS. */
export function expandUnitsForSpeech(input: string, lang: string = "en-GB"): string {
  if (!input) return input;
  const s = speakLang(lang);
  let text = input;

  // Normalize degree glyph / spaced letter forms first: 13°C, 13 °C, 13C, 13 C
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*°\s*([CF])\b/gi, "$1$2");
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s+([CF])\b/gi, "$1$2");

  if (isPolish(s)) {
    text = text.replace(/(-?\d+(?:[.,]\d+)?)C\b/gi, (_, n) => `${n} ${plForm(parseNum(n), { one: "stopień Celsjusza", few: "stopnie Celsjusza", many: "stopni Celsjusza" })}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)F\b/gi, (_, n) => `${n} ${plForm(parseNum(n), { one: "stopień Fahrenheita", few: "stopnie Fahrenheita", many: "stopni Fahrenheita" })}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\/h\b/gi, (_, n) => `${n} kilometrów na godzinę`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mph\b/gi, (_, n) => `${n} mil na godzinę`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, n) => `${n} ${plForm(parseNum(n), { one: "kilometr", few: "kilometry", many: "kilometrów" })}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mi\b/gi, (_, n) => `${n} ${plForm(parseNum(n), { one: "mila", few: "mile", many: "mil" })}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n} procent`);
    return text;
  }

  if (isFrench(s)) {
    text = text.replace(/(-?\d+(?:[.,]\d+)?)C\b/gi, (_, n) => `${n} ${frForm(parseNum(n), "degré Celsius", "degrés Celsius")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)F\b/gi, (_, n) => `${n} ${frForm(parseNum(n), "degré Fahrenheit", "degrés Fahrenheit")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\/h\b/gi, (_, n) => `${n} kilomètres par heure`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mph\b/gi, (_, n) => `${n} miles par heure`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, n) => `${n} ${frForm(parseNum(n), "kilomètre", "kilomètres")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mi\b/gi, (_, n) => `${n} ${frForm(parseNum(n), "mile", "miles")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n} pour cent`);
    return text;
  }

  if (isMexicanSpanish(s)) {
    text = text.replace(/(-?\d+(?:[.,]\d+)?)C\b/gi, (_, n) => `${n} ${esForm(parseNum(n), "grado Celsius", "grados Celsius")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)F\b/gi, (_, n) => `${n} ${esForm(parseNum(n), "grado Fahrenheit", "grados Fahrenheit")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\/h\b/gi, (_, n) => `${n} kilómetros por hora`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mph\b/gi, (_, n) => `${n} millas por hora`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, n) => `${n} ${esForm(parseNum(n), "kilómetro", "kilómetros")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mi\b/gi, (_, n) => `${n} ${esForm(parseNum(n), "milla", "millas")}`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n} por ciento`);
    return text;
  }

  if (isHindi(s)) {
    text = text.replace(/(-?\d+(?:[.,]\d+)?)C\b/gi, (_, n) => `${n} डिग्री सेल्सियस`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)F\b/gi, (_, n) => `${n} डिग्री फ़ारेनहाइट`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\/h\b/gi, (_, n) => `${n} किलोमीटर प्रति घंटा`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mph\b/gi, (_, n) => `${n} मील प्रति घंटा`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, n) => `${n} किलोमीटर`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mi\b/gi, (_, n) => `${n} मील`);
    text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n} प्रतिशत`);
    return text;
  }

  // Default EN
  text = text.replace(/(-?\d+(?:[.,]\d+)?)C\b/gi, (_, n) => `${n} ${enForm(parseNum(n), "degree Celsius", "degrees Celsius")}`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)F\b/gi, (_, n) => `${n} ${enForm(parseNum(n), "degree Fahrenheit", "degrees Fahrenheit")}`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\/h\b/gi, (_, n) => `${n} kilometers per hour`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mph\b/gi, (_, n) => `${n} miles per hour`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, n) => `${n} ${enForm(parseNum(n), "kilometer", "kilometers")}`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*mi\b/gi, (_, n) => `${n} ${enForm(parseNum(n), "mile", "miles")}`);
  text = text.replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n} percent`);
  return text;
}
