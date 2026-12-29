import { describe, expect, it } from "vitest";
import { isAppOrigin, notePairFail, pairBlocked, rateKey } from "./handler.js";
import { clientIp } from "../util/clientIp.js";

describe("isAppOrigin", () => {
  it("trusts only the app's own origin for cookie sessions", () => {
    expect(isAppOrigin("https://app.example.com", "https://app.example.com/")).toBe(true);
    expect(isAppOrigin("https://evil.example", "https://app.example.com")).toBe(false);
    expect(isAppOrigin("http://localhost:3010", "https://app.example.com")).toBe(false);
    expect(isAppOrigin(undefined, "https://app.example.com")).toBe(false);
  });
});


describe("pair code guessing", () => {
  it("blocks an IP after 10 wrong codes for 10 minutes", () => {
    const t = 1_000_000;
    for (let i = 0; i < 9; i++) notePairFail("1.2.3.4", t);
    expect(pairBlocked("1.2.3.4", t)).toBe(false);
    notePairFail("1.2.3.4", t);
    expect(pairBlocked("1.2.3.4", t)).toBe(true);
    expect(pairBlocked("1.2.3.4", t + 10 * 60 * 1000 + 1)).toBe(false);
    expect(pairBlocked("5.6.7.8", t)).toBe(false);
  });
});

describe("clientIp", () => {
  it("uses the proxy's forwarded address only behind a private proxy", () => {
    expect(clientIp("::ffff:172.18.0.5", "203.0.113.7")).toBe("203.0.113.7");
    expect(clientIp("172.18.0.5", "6.6.6.6, 203.0.113.7")).toBe("203.0.113.7");
    expect(clientIp("198.51.100.2", "1.1.1.1")).toBe("198.51.100.2");
  });
});

describe("rate keys", () => {
  it("groups an IPv6 /64 together", () => {
    expect(rateKey("2001:db8:1:2::a")).toBe("2001:db8:1:2::/64");
    expect(rateKey("2001:0db8:0001:0002:ffff::1")).toBe("2001:db8:1:2::/64");
    expect(rateKey("203.0.113.7")).toBe("203.0.113.7");
  });

  it("blocks a /64 that rotates addresses; unrelated failures do not block other IPs", () => {
    const t = 5_000_000;
    for (let i = 0; i < 10; i++) notePairFail(`2001:db8:9:9::${i + 1}`, t);
    expect(pairBlocked("2001:db8:9:9::ffff", t)).toBe(true);
    expect(pairBlocked("2001:db8:9:8::1", t)).toBe(false);
    Array.from({ length: 400 }, (_, i) => notePairFail(`10.1.${Math.floor(i / 9)}.${i % 9}`, t));
    expect(pairBlocked("198.51.100.99", t)).toBe(false);
  });
});
