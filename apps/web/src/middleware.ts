import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_HEADER, PUBLIC_PATHS, splitLocale } from "@/lib/localePath";

/** Serve /pl/pricing from the /pricing page, telling it which language the address asked for. */
export function middleware(request: NextRequest) {
  const { locale, path } = splitLocale(request.nextUrl.pathname);
  const headers = new Headers(request.headers);
  headers.set(LOCALE_HEADER, locale ?? "en");
  if (!locale) return NextResponse.next({ request: { headers } });

  const url = request.nextUrl.clone();
  url.pathname = path;
  // /en/... duplicates the unprefixed page, and app pages have no language addresses.
  if (locale === "en" || !PUBLIC_PATHS.includes(path)) return NextResponse.redirect(url, 308);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = { matcher: ["/((?!api|_next|files|ws|status|.*\\..*).*)"] };
