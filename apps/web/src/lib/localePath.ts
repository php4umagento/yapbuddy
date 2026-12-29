import { AGENT_SETUP_PATH } from "./agentIntegrations";

/** Public pages have one address per language: English unprefixed, others under /pl, /fr, /es, /hi. */
export const SITE_LOCALES = ["en", "pl", "fr", "es", "hi"] as const;
export type SiteLocale = (typeof SITE_LOCALES)[number];

export const PUBLIC_PATHS = ["/", "/pricing", "/buy", "/self-host", "/faq", "/changelog", "/privacy", "/terms", AGENT_SETUP_PATH];

export const LOCALE_HEADER = "x-yb-locale";

export function splitLocale(pathname: string): { locale: SiteLocale | null; path: string } {
  const [, first = "", ...rest] = pathname.split("/");
  const locale = SITE_LOCALES.find((l) => l === first) ?? null;
  return locale ? { locale, path: `/${rest.join("/")}` } : { locale: null, path: pathname };
}

/** Add the language prefix to a public link; app pages and external links stay as they are. */
export function localizedHref(href: string, locale: SiteLocale): string {
  if (!href.startsWith("/")) return href;
  const at = href.search(/[?#]/);
  const path = at < 0 ? href : href.slice(0, at);
  const tail = at < 0 ? "" : href.slice(at);
  if (locale === "en" || !PUBLIC_PATHS.includes(path)) return href;
  return `/${locale}${path === "/" ? "" : path}${tail}`;
}
