import type { Metadata } from "next";
import { t, type Locale, type MessageKey } from "@yapbuddy/i18n";
import { localizedHref, SITE_LOCALES } from "@/lib/localePath";
import { requestLocale } from "@/lib/server";

export const SITE_URL = "https://yapbuddy.com";

export function absoluteUrl(path: string, locale: Locale): string {
  const href = localizedHref(path, locale);
  return `${SITE_URL}${href === "/" ? "" : href}`;
}

export function languageUrls(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(SITE_LOCALES.map((l) => [l, absoluteUrl(path, l)])),
    "x-default": absoluteUrl(path, "en"),
  };
}

export type SeoPage = "home" | "pricing" | "buy" | "selfHost" | "faq" | "changelog" | "privacy" | "terms" | "integrations";

export async function pageMetadata(page: SeoPage, path: string): Promise<Metadata> {
  const locale = await requestLocale();
  const title = t(locale, `meta.${page}.title` as MessageKey);
  const description = t(locale, `meta.${page}.desc` as MessageKey);
  const url = absoluteUrl(path, locale);
  const full = page === "home" ? title : `${title} · YapBuddy`;
  return {
    title: { absolute: full },
    description,
    alternates: { canonical: url, languages: languageUrls(path) },
    openGraph: { type: "website", siteName: "YapBuddy", title: full, description, url, locale, images: ["/opengraph-image"] },
    twitter: { card: "summary_large_image", title: full, description, images: ["/opengraph-image"] },
  };
}

/** Structured data for search and answer engines. `<` is escaped so text cannot close the tag. */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
