import { describe, expect, it } from "vitest";
import { en, fr, pl } from "./catalogs.js";
import { es } from "./catalogs-es.js";
import { hi } from "./catalogs-hi.js";
import { homeEn } from "./catalogs-home.js";
import { siteEn } from "./catalogs-site.js";
import { getCatalog, LOCALES, t } from "./index.js";

describe("i18n", () => {
  it("pl and fr have exactly the en keys", () => {
    const keys = Object.keys(en).sort();
    expect(Object.keys(pl).sort()).toEqual(keys);
    expect(Object.keys(fr).sort()).toEqual(keys);
  });

  it("returns English and Polish strings", () => {
    expect(t("en", "nav.talk")).toBe("Talk");
    expect(t("pl", "nav.talk")).toBe("Rozmowa");
  });

  it("es and hi include telemetry, theme, and privacy telemetry keys", () => {
    const needed = [
      "account.telemetryTitle",
      "account.telemetryBody",
      "account.telemetryOptIn",
      "account.telemetryOn",
      "account.telemetryOff",
      "account.telemetrySelfHost",
      "account.telemetryDeployOff",
      "persona.uiTheme",
      "persona.uiThemeClassic",
      "persona.uiThemeCaptionHeavy",
      "persona.uiBg",
      "persona.uiBgBlack",
      "persona.uiBgNight",
      "persona.uiBgSunset",
      "persona.uiBgSlate",
      "hosted.gateError",
      "hosted.gateRetry",
      "waitlist.resubTitle",
      "waitlist.resubOk",
      "waitlist.resubWorking",
      "nav.status",
      "nav.language",
      "nav.skip",
      "talk.langLine",
      "devices.noSticksTalk",
      "devices.openTalk",
      "privacy.telemetry",
      "privacy.telemetryBody",
    ] as const;
    for (const key of needed) {
      expect(es[key], `es ${key}`).toBeTruthy();
      expect(hi[key], `hi ${key}`).toBeTruthy();
    }
  });

  it("includes installer and recovery copy in every locale", () => {
    const keys = Object.keys(en).filter((key) => key.startsWith("selfHost."));
    for (const catalog of [en, pl, fr, es, hi]) {
      const messages: Record<string, string> = catalog;
      for (const key of keys) expect(messages[key], key).toBeTruthy();
    }
  });

  it("home and site keys exist in every locale", () => {
    const extra = [...Object.keys(homeEn), ...Object.keys(siteEn)];
    for (const locale of LOCALES) {
      const catalog = getCatalog(locale);
      for (const key of extra) {
        expect(catalog[key], `${locale} ${key}`).toBeTruthy();
      }
    }
  });
});
