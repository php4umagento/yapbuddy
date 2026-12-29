import { describe, expect, it } from "vitest";
import {
  countryFromHeaders,
  hostedGeoDenied,
  trustedCountryFromHeaders,
} from "./geoDeny.js";

describe("geoDeny", () => {
  it("reads Cloudflare country and ignores unknown", () => {
    expect(countryFromHeaders({ "cf-ipcountry": "cn" })).toBe("CN");
    expect(countryFromHeaders({ "cf-ipcountry": "XX" })).toBeNull();
    expect(countryFromHeaders({})).toBeNull();
  });

  it("honors CF-IPCountry only on a Cloudflare hop", () => {
    expect(
      trustedCountryFromHeaders({
        "cf-ipcountry": "US",
        "x-yb-geo-edge": "cloudflare",
      }),
    ).toBe("US");
    expect(trustedCountryFromHeaders({ "cf-ipcountry": "US" })).toBeNull();
  });

  it("denies hosted CN and unknown country", () => {
    expect(hostedGeoDenied("hosted", "CN")).toBe(true);
    expect(hostedGeoDenied("hosted", "PL")).toBe(false);
    expect(hostedGeoDenied("hosted", null)).toBe(true);
    expect(hostedGeoDenied("selfhosted", "CN")).toBe(false);
    expect(hostedGeoDenied("selfhosted", null)).toBe(false);
  });
});
