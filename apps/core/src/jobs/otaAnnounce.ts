import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

/** Spoken just before Stick applies a firmware.offer. */
export function otaUpdatingLine(
  lang: Persona["speakingLanguage"],
  version?: string,
): string {
  const v = (version ?? "").trim();
  return pickSpeak(speakLang(lang), {
    en: v
      ? `Hold on, I'm updating myself to ${v}. Be right back.`
      : "Hold on, I'm updating myself. Be right back.",
    pl: v
      ? `Sekunda, aktualizuję się do ${v}. Zaraz wracam.`
      : "Sekunda, aktualizuję się. Zaraz wracam.",
    fr: v
      ? `Attends, je me mets à jour vers ${v}. Je reviens.`
      : "Attends, je me mets à jour. Je reviens.",
    es: v
      ? `Aguanta, me actualizo a ${v}. Ya vuelvo.`
      : "Aguanta, me estoy actualizando. Ya vuelvo.",
    hi: v
      ? `रुको, मैं खुद को ${v} पर अपडेट कर रहा हूँ। अभी आता हूँ।`
      : "रुको, मैं खुद को अपडेट कर रहा हूँ। अभी आता हूँ।",
  });
}

/** Spoken on first connect after a successful OTA reboot. */
export function otaUpdatedLine(lang: Persona["speakingLanguage"], version?: string): string {
  const v = (version ?? "").trim();
  return pickSpeak(speakLang(lang), {
    en: v
      ? `Update done, I'm on ${v} now. Good as new.`
      : "Update done, I'm back, good as new.",
    pl: v
      ? `Aktualizacja gotowa, mam ${v}. Jak nowy.`
      : "Aktualizacja gotowa, wróciłem, jak nowy.",
    fr: v
      ? `Mise à jour terminée, je suis en ${v}. Comme neuf.`
      : "Mise à jour terminée, je suis de retour, comme neuf.",
    es: v
      ? `Listo, ya ando en ${v}. Como nuevo.`
      : "Listo, ya volví, como nuevo.",
    hi: v
      ? `अपडेट हो गया, अब ${v} पर हूँ। बिल्कुल नया।`
      : "अपडेट हो गया, मैं वापस आ गया, बिल्कुल नया।",
  });
}
