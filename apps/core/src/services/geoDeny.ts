/** Hosted geo refuse — COMPLIANCE.md Path A. Self-host never denies. */

export const HOSTED_GEO_DENY = new Set(["CN"]);

type HeaderBag = { [key: string]: string | string[] | undefined } | Headers;

function headerValue(headers: HeaderBag, name: string): string {
  const raw =
    headers instanceof Headers
      ? headers.get(name)
      : headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? "").trim();
}

export function countryFromHeaders(headers: HeaderBag): string | null {
  const country = headerValue(headers, "cf-ipcountry").toUpperCase();
  if (!country || country === "XX" || country === "T1") return null;
  return country;
}

/** CF-IPCountry is authoritative only when the edge marked the hop as Cloudflare. */
export function trustedCountryFromHeaders(headers: HeaderBag): string | null {
  if (headerValue(headers, "x-yb-geo-edge").toLowerCase() !== "cloudflare") return null;
  return countryFromHeaders(headers);
}

export function hostedGeoDenied(
  deployMode: string,
  country: string | null,
): boolean {
  if (deployMode !== "hosted") return false;
  if (!country) return true;
  return HOSTED_GEO_DENY.has(country);
}
