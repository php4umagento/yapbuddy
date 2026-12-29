"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  LOCALES,
  t as translate,
  type Locale,
  type MessageKey,
  type MessageVars,
} from "@yapbuddy/i18n";
import { usePathname } from "next/navigation";
import { localizedHref, PUBLIC_PATHS, splitLocale } from "@/lib/localePath";

const LOCALE_KEY = "yapbuddy_locale";

const Ctx = createContext<{
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: MessageKey, vars?: MessageVars) => string;
} | null>(null);

function isLocale(v: string | null): v is Locale {
  return !!v && (LOCALES as readonly string[]).includes(v);
}

function detectBrowserLocale(): Locale {
  if (typeof navigator === "undefined") return "en";
  const langs = navigator.languages?.length
    ? navigator.languages
    : navigator.language
      ? [navigator.language]
      : ["en"];
  if (langs.some((l) => l.toLowerCase().startsWith("pl"))) return "pl";
  if (langs.some((l) => l.toLowerCase().startsWith("fr"))) return "fr";
  if (langs.some((l) => l.toLowerCase().startsWith("es"))) return "es";
  if (langs.some((l) => l.toLowerCase().startsWith("hi"))) return "hi";
  return "en";
}

/** null = no explicit choice yet → use Accept-Language / browser. */
export function readStoredLocale(): Locale | null {
  if (typeof window === "undefined") return null;
  try {
    const v = localStorage.getItem(LOCALE_KEY);
    return isLocale(v) ? v : null;
  } catch {
    return null;
  }
}

/** True when the visitor (or nav switcher) picked a UI language explicitly. */
export function hasExplicitLocale(): boolean {
  return readStoredLocale() != null;
}

export function I18nProvider({ children, initialLocale = "en" }: { children: ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [ready, setReady] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const { locale: inUrl, path } = splitLocale(window.location.pathname);
    if (inUrl) {
      setLocaleState(inUrl);
    } else {
      // Public pages never redirect on browser language (search engines advise against it), only on a picked one.
      const preferred = readStoredLocale() ?? (PUBLIC_PATHS.includes(path) ? "en" : detectBrowserLocale());
      if (preferred !== "en" && PUBLIC_PATHS.includes(path)) {
        window.location.replace(localizedHref(path, preferred) + window.location.search + window.location.hash);
        return;
      }
      setLocaleState(preferred);
    }
    setReady(true);
  }, [pathname]);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.lang = locale;
  }, [locale, ready]);

  const setLocale = (l: Locale) => {
    try {
      localStorage.setItem(LOCALE_KEY, l);
    } catch {
      /* ignore */
    }
    const { path } = splitLocale(window.location.pathname);
    if (PUBLIC_PATHS.includes(path)) {
      window.location.assign(localizedHref(path, l) + window.location.search + window.location.hash);
      return;
    }
    setLocaleState(l);
  };

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      t: (key: MessageKey, vars?: MessageVars) => translate(locale, key, vars),
    }),
    [locale],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("I18nProvider missing");
  return ctx;
}
