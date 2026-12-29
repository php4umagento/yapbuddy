"use client";

import { useEffect, type ReactNode } from "react";
import { uiLocaleFromSpeaking, type Persona } from "@yapbuddy/protocol";
import { api } from "@/lib/api";
import type { Locale } from "@yapbuddy/i18n";
import { hasExplicitLocale, I18nProvider, useI18n } from "@/lib/i18n";
import { PUBLIC_PATHS, splitLocale } from "@/lib/localePath";
import { PublicConfigContext, type PublicConfig } from "@/lib/publicConfig";

/**
 * If the visitor hasn't picked a UI language yet, follow the buddy's speaking
 * language when logged in. An explicit switcher choice (localStorage) always wins.
 */
function LocaleFromBuddy({ children }: { children: ReactNode }) {
  const { setLocale } = useI18n();

  useEffect(() => {
    // Public pages take their language from the address.
    if (hasExplicitLocale() || PUBLIC_PATHS.includes(splitLocale(window.location.pathname).path)) return;
    void api<{ persona: Persona | null }>("/api/persona")
      .then((r) => {
        if (!r.persona || hasExplicitLocale()) return;
        setLocale(uiLocaleFromSpeaking(r.persona.speakingLanguage));
      })
      .catch(() => undefined);
  }, [setLocale]);

  return children;
}

export function Providers({ children, locale, config }: { children: ReactNode; locale: Locale; config: PublicConfig }) {
  return (
    <PublicConfigContext.Provider value={config}>
      <I18nProvider initialLocale={locale}>
        <LocaleFromBuddy>{children}</LocaleFromBuddy>
      </I18nProvider>
    </PublicConfigContext.Provider>
  );
}
