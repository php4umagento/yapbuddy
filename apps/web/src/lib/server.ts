import { headers } from "next/headers";
import type { Locale } from "@yapbuddy/i18n";
import { LOCALE_HEADER, SITE_LOCALES } from "@/lib/localePath";
import type { PublicConfig } from "@/lib/publicConfig";

export async function requestLocale(): Promise<Locale> {
  const value = (await headers()).get(LOCALE_HEADER);
  return SITE_LOCALES.find((l) => l === value) ?? "en";
}

export async function serverConfig(): Promise<PublicConfig> {
  try {
    const res = await fetch(`${process.env.CORE_HTTP_URL || "http://core:8081"}/api/config/public`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { waitlistMode?: boolean; plans?: PublicConfig["plans"] };
    return { waitlist: body.waitlistMode !== false, plans: body.plans ?? [] };
  } catch {
    return { waitlist: null, plans: [] };
  }
}
