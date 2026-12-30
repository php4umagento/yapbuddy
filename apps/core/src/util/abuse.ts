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
    const until = this.histories.get(ip)?.until ?? 0;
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
