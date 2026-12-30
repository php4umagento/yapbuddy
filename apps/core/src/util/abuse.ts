import type { Duplex } from "node:stream";

// Any web page can make its visitor's browser send junk here. Count that apart, so the ban it
// earns blocks only cross-site requests, never the visitor's own sessions or sticks. The header
// can be faked, so the split is one-way: a ban on the plain address covers this bucket too, and
// rateOk gives it only a fraction of the quota.
export function abuseKey(ip: string, fetchSite: string | string[] | undefined) {
  return fetchSite === "cross-site" && ip !== "unknown" ? `cross:${ip}` : ip;
}

// Node drops its own error listener on upgrade: an unhandled reset would take the process down.
export function refuseUpgrade(socket: Duplex, status: string, headers = "") {
  socket.on("error", () => socket.destroy());
  socket.write(`HTTP/1.1 ${status}\r\n${headers}Connection: close\r\n\r\n`);
  socket.destroy();
}

const minute = 60_000;
const day = 1440 * minute;
const windowMs = 5 * minute;
const rules = {
  unauthorized: { threshold: 20, duration: 15 * minute },
  malformed: { threshold: 10, duration: 15 * minute },
  unknown_route: { threshold: 30, duration: 30 * minute },
  rate_limited: { threshold: 10, duration: 60 * minute },
};
type Reason = keyof typeof rules;
type History = {
  hits: Partial<Record<Reason, number[]>>;
  bans: number[];
  until: number;
  expires: number;
};

// One bounded, process-local history shared across HTTP and both WebSocket gateways.
// Keys are already normalized by floodKey. Never ban the shared missing-address key.
export class AbuseGuard {
  private histories = new Map<string, History>();
  private nextSweep = 0;

  retryAfter(ip: string, now = Date.now()) {
    const until = Math.max(
      this.histories.get(ip)?.until ?? 0,
      ip.startsWith("cross:") ? this.histories.get(ip.slice(6))?.until ?? 0 : 0,
    );
    return Math.max(0, Math.ceil((until - now) / 1000));
  }

  record(ip: string, reason: Reason, source: "http" | "ws" | "plugin", now = Date.now()) {
    if (ip === "unknown" || this.retryAfter(ip, now)) return;
    if (now >= this.nextSweep) {
      for (const [key, history] of this.histories) {
        if (history.expires <= now) this.histories.delete(key);
      }
      this.nextSweep = now + minute;
    }
    let history = this.histories.get(ip);
    if (!history) {
      if (this.histories.size >= 16_384) return;
      history = { hits: {}, bans: [], until: 0, expires: 0 };
      this.histories.set(ip, history);
    }
    const hits = (history.hits[reason] ?? []).filter(t => now - t < windowMs);
    hits.push(now);
    history.hits[reason] = hits;
    history.expires = Math.max(history.expires, now + windowMs);
    const event = { ip, source, reason, count: hits.length };
    const rule = rules[reason];
    if (hits.length < rule.threshold) {
      if (hits.length === 2) console.warn(JSON.stringify({ msg: "repeated_violation", ...event }));
      return;
    }
    history.hits = {};
    history.bans = history.bans.filter(t => now - t < day);
    history.bans.push(now);
    history.until = now + (history.bans.length >= 3 ? day : rule.duration);
    history.expires = now + day;
    console.warn(JSON.stringify({
      msg: "ip_banned", ...event, bans24h: history.bans.length, until: new Date(history.until).toISOString(),
    }));
  }
}

export const abuse = new AbuseGuard();
