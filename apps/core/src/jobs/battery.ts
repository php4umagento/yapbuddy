import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";

/** Percent levels the buddy speaks up at. */
const LEVELS = [50, 25, 10];
/** Gauge jitter allowed before a level can fire again. */
const REARM_MARGIN = 5;
const NONE = 101;

/**
 * `announced` is the lowest level already spoken (undefined = none).
 * Returns whether to speak now and the value to remember.
 */
export function batteryAlert(
  announced: number | undefined,
  pct: number,
): { speak: boolean; announced: number } {
  const lowestFor = (p: number) => LEVELS.filter((l) => p <= l).at(-1) ?? NONE;
  let last = announced ?? NONE;
  if (pct > last + REARM_MARGIN) last = lowestFor(pct - REARM_MARGIN); // charged back up
  const level = lowestFor(pct);
  return level < last ? { speak: true, announced: level } : { speak: false, announced: last };
}

/** Gate used by warnBattery before speaking a low-battery line. */
export function shouldWarnBattery(opts: {
  charging?: boolean;
  turnInProgress?: boolean;
  busyUntil?: number;
  now?: number;
}): boolean {
  if (opts.charging) return false;
  if (opts.turnInProgress) return false;
  if ((opts.busyUntil ?? 0) > (opts.now ?? Date.now())) return false;
  return true;
}

export function batteryLine(lang: Persona["speakingLanguage"], pct: number): string {
  const s = speakLang(lang);
  if (pct <= 10) {
    return pickSpeak(s, {
      en: `Only ${pct}% battery left. Plug me in, quick!`,
      pl: `Zostało ${pct}% baterii. Podłącz mnie, szybko!`,
      fr: `Il ne reste que ${pct}% de batterie. Branche-moi vite !`,
      es: `Solo ${pct}% de batería. ¡Enchúfame ya!`,
    });
  }
  if (pct <= 25) {
    return pickSpeak(s, {
      en: `Battery at ${pct}%. Time to find the charger.`,
      pl: `Bateria ${pct}%. Pora pomyśleć o ładowarce.`,
      fr: `Batterie à ${pct}%. Il est temps de trouver le chargeur.`,
      es: `Batería al ${pct}%. Hora de buscar el cargador.`,
    });
  }
  return pickSpeak(s, {
    en: `I'm at ${pct}% battery. Half of it is gone.`,
    pl: `Mam ${pct}% baterii. Połowa już za nami.`,
    fr: `J'ai ${pct}% de batterie. La moitié est partie.`,
    es: `Ando al ${pct}% de batería. Ya se fue la mitad.`,
  });
}