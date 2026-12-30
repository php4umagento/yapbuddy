import { describe, expect, it, vi } from "vitest";
import { AbuseGuard } from "./abuse.js";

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
