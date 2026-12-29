import { describe, expect, it, beforeEach } from "vitest";
import { floodKey, rateOk, resetRateLimits } from "./rateLimit.js";

describe("floodKey", () => {
  it("keeps IPv4", () => {
    expect(floodKey("203.0.113.9")).toBe("203.0.113.9");
  });

  it("folds IPv6 to /64", () => {
    expect(floodKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
  });
});

describe("rateOk", () => {
  beforeEach(() => resetRateLimits());

  it("allows up to max then blocks", () => {
    const t0 = 1_000_000;
    expect(rateOk("t", "a", 3, 60_000, t0)).toBe(true);
    expect(rateOk("t", "a", 3, 60_000, t0 + 1)).toBe(true);
    expect(rateOk("t", "a", 3, 60_000, t0 + 2)).toBe(true);
    expect(rateOk("t", "a", 3, 60_000, t0 + 3)).toBe(false);
    expect(rateOk("t", "b", 3, 60_000, t0 + 3)).toBe(true);
  });

  it("expires hits outside the window", () => {
    const t0 = 2_000_000;
    expect(rateOk("t2", "a", 1, 1000, t0)).toBe(true);
    expect(rateOk("t2", "a", 1, 1000, t0 + 500)).toBe(false);
    expect(rateOk("t2", "a", 1, 1000, t0 + 1001)).toBe(true);
  });
});
