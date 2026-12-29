import { en, pl, fr } from "./catalogs.js";
import { es } from "./catalogs-es.js";
import { hi } from "./catalogs-hi.js";
import { homeEn, homeEs, homeFr, homeHi, homePl, type HomeKey } from "./catalogs-home.js";
import { siteEn, siteEs, siteFr, siteHi, sitePl, type SiteKey } from "./catalogs-site.js";

export type Locale = "en" | "pl" | "fr" | "es" | "hi";
export type MessageKey = keyof typeof en | HomeKey | SiteKey;
export type MessageVars = Record<string, string | number>;

export const LOCALES: readonly Locale[] = ["en", "pl", "fr", "es", "hi"] as const;

const catalogs: Record<Locale, Record<string, string>> = {
  en: { ...en, ...homeEn, ...siteEn },
  pl: { ...pl, ...homePl, ...sitePl },
  fr: { ...fr, ...homeFr, ...siteFr },
  es: { ...es, ...homeEs, ...siteEs },
  hi: { ...hi, ...homeHi, ...siteHi },
};

/** `{name}` placeholders in the message are replaced from `vars`. */
export function t(locale: Locale, key: MessageKey, vars?: MessageVars): string {
  const msg = catalogs[locale][key] ?? catalogs.en[key] ?? key;
  return vars ? msg.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : msg;
}

export function getCatalog(locale: Locale): Record<string, string> {
  return catalogs[locale];
}

export { en, pl, fr, es, hi };
