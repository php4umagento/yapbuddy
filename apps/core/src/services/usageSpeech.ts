import type { UsageSnapshot } from "./billing.js";
import { pickSpeak } from "../voice/speakLang.js";

// Account totals come directly from the meter. No external agent sees the question.
export function usageSpeech(text: string, language: string, usage: UsageSnapshot) {
  const query = text.toLowerCase().trim();
  if (!/(how many (?:talk )?(?:turns|conversations|messages)|my (?:plan|usage|allowance)\b|what plan am i on|when .*turns reset|ile .*?(?:tur|rozmów|wiadomości)|jaki mam plan|combien .*?(?:tours|messages)|cuántos .*?(?:turnos|mensajes)|कितने .*?(?:टर्न|संदेश))/.test(query)) return null;
  const plan = usage.tier === "plus" ? "Plus" : "Standard";
  const regular = usage.periodRemaining > 0 && usage.dayRemaining > 0;
  const month = usage.periodRemaining + usage.bonusTurns - 1;
  const today = Math.min(usage.periodRemaining, usage.dayRemaining) + usage.bonusTurns - 1;
  const used = usage.dayUsed + 1;
  const reset = usage.resetAt ? new Date(usage.resetAt).toLocaleDateString(language.replace("_", "-"), {
    timeZone: "UTC", month: "long", day: "numeric",
  }) : "";
  if (!regular && usage.bonusTurns <= 0) return null;
  return pickSpeak(language, {
    en: `You're on ${plan}. Including this answer, you've used ${used} turns today. You have ${today} left today and ${month} this month.${reset ? " Next reset on " + reset + "." : ""}`,
    pl: `Masz plan ${plan}. Wykorzystane dziś tury, razem z tą odpowiedzią: ${used}. Pozostało ${today} na dziś i ${month} na miesiąc.${reset ? " Odnowienie " + reset + "." : ""}`,
    fr: `Plan ${plan}. Avec cette réponse, tu as utilisé ${used} tours aujourd'hui. Il en reste ${today} aujourd'hui et ${month} ce mois-ci.${reset ? " Renouvellement le " + reset + "." : ""}`,
    es: `Plan ${plan}. Con esta respuesta llevas ${used} turnos hoy. Te quedan ${today} hoy y ${month} este mes.${reset ? " Se renueva el " + reset + "." : ""}`,
    hi: `आपका प्लान ${plan} है। इस जवाब सहित आज ${used} टर्न इस्तेमाल हुए। आज ${today} और इस महीने ${month} टर्न बचे हैं।${reset ? " अगला रीसेट " + reset + "।" : ""}`,
  });
}
