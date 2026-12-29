import { describe, expect, it } from "vitest";
import { localizedHref, splitLocale } from "./localePath";

describe("locale paths", () => {
  it("splits a language prefix", () => {
    expect(splitLocale("/pl")).toEqual({ locale: "pl", path: "/" });
    expect(splitLocale("/fr/buy")).toEqual({ locale: "fr", path: "/buy" });
    expect(splitLocale("/privacy")).toEqual({ locale: null, path: "/privacy" });
  });

  it("prefixes public links only", () => {
    expect(localizedHref("/", "pl")).toBe("/pl");
    expect(localizedHref("/#waitlist", "es")).toBe("/es#waitlist");
    expect(localizedHref("/buy?m=stick-s3", "hi")).toBe("/hi/buy?m=stick-s3");
    expect(localizedHref("/account?tab=plan", "pl")).toBe("/account?tab=plan");
    expect(localizedHref("/pricing", "en")).toBe("/pricing");
  });
});
