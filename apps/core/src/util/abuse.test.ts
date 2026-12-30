import { describe, expect, it, vi } from "vitest";
import { PassThrough } from "node:stream";
import { abuseKey, AbuseGuard, refuseUpgrade } from "./abuse.js";
import { rateOk } from "./rateLimit.js";

describe("shared abuse history", () => {
  it.each([
    ["unauthorized", 20, 900],
    ["malformed", 10, 900],
    ["unknown_route", 30, 1800],
    ["rate_limited", 10, 3600],
  ] as const)("blocks %s at the threshold and expires without extension", (reason, limit, seconds) => {
    const guard = new AbuseGuard();
    const ip = "203.0.113.10";
    for (let i = 1; i < limit; i++) guard.record(ip, reason, "http", 0);
    expect(guard.retryAfter(ip, 0)).toBe(0);
    guard.record(ip, reason, "ws", 0);
    expect(guard.retryAfter(ip, 0)).toBe(seconds);
    expect(guard.retryAfter("203.0.113.11", 0)).toBe(0);
    const end = seconds * 1000;
    for (let i = 0; i < limit; i++) guard.record(ip, reason, "plugin", end - 1);
    expect(guard.retryAfter(ip, end - 1)).toBe(1);
    expect(guard.retryAfter(ip, end)).toBe(0);
  });

  it("expires old strikes, escalates the third ban and ages out ban history", () => {
    const guard = new AbuseGuard();
    const ip = "203.0.113.12";
    const strike = (now: number, n = 10) => {
      for (let i = 0; i < n; i++) guard.record(ip, "malformed", "http", now);
      return guard.retryAfter(ip, now);
    };
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(strike(0, 9)).toBe(0);
      expect(strike(300_000, 1)).toBe(0);
      expect(strike(300_000, 9)).toBe(900);
      expect(strike(1_200_000)).toBe(900);
      expect(strike(2_100_000)).toBe(86400);
      expect(JSON.parse(log.mock.calls.at(-1)![0])).toMatchObject({ msg: "ip_banned", bans24h: 3, ip });
      expect(strike(2_100_000 + 86_400_000)).toBe(900);
    } finally {
      log.mockRestore();
    }
  });
});

describe("cross-site requests", () => {
  it("earn a ban that does not reach the visitor's own requests", () => {
    const guard = new AbuseGuard();
    const own = "203.0.113.20";
    const cross = abuseKey(own, "cross-site");
    for (let i = 0; i < 30; i++) guard.record(cross, "unknown_route", "http", 0);
    expect(guard.retryAfter(cross, 0)).toBe(1800);
    expect(guard.retryAfter(own, 0)).toBe(0);
    for (let i = 0; i < 30; i++) guard.record(own, "unknown_route", "http", 0);
    const other = "203.0.113.21";
    for (let i = 0; i < 30; i++) guard.record(other, "unknown_route", "http", 0);
    expect(guard.retryAfter(abuseKey(other, "cross-site"), 0)).toBe(1800);
    expect(abuseKey(own, "same-origin")).toBe(own);
    expect(abuseKey(own, undefined)).toBe(own);
    expect(abuseKey("unknown", "cross-site")).toBe("unknown");
  });
});

describe("refused upgrades", () => {
  it("close the socket and survive a later reset", () => {
    const written: string[] = [];
    const socket = new PassThrough();
    socket.write = ((chunk: string) => (written.push(chunk), true)) as typeof socket.write;
    refuseUpgrade(socket, "429 Too Many Requests", "Retry-After: 5\r\n");
    expect(written.join("")).toBe("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 5\r\nConnection: close\r\n\r\n");
    expect(socket.destroyed).toBe(true);
    expect(() => socket.emit("error", new Error("ECONNRESET"))).not.toThrow();
  });
});

describe("cross-site quota", () => {
  it("is a quarter of the normal one", () => {
    const allowed = (key: string) => Array.from({ length: 20 }, () => rateOk("cross_test", key, 8, 60_000, 0))
      .filter(Boolean).length;
    expect(allowed("203.0.113.30")).toBe(8);
    expect(allowed(abuseKey("203.0.113.30", "cross-site"))).toBe(2);
  });
});
