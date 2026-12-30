/**
 * In-memory sliding-window rate limits (per Core process).
 * Fine for single-node desk/prod; move to Redis if Core is multi-replica.
 */

/** IPv6 users own a /64 — same unit as pairing flood keys. */
export function floodKey(ip: string): string {
  const cleaned = ip.replace(/^::ffff:/, "");
  if (!cleaned.includes(":")) return cleaned || "unknown";
  const [head, tail = ""] = cleaned.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${full
    .slice(0, 4)
    .map((h) => h.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

type Bucket = Map<string, number[]>;

const buckets = new Map<string, Bucket>();

function bucket(name: string): Bucket {
  let b = buckets.get(name);
  if (!b) {
    b = new Map();
    buckets.set(name, b);
  }
  return b;
}

/**
 * Record a hit. Returns true if under the limit (allowed), false if over (reject).
 * Does not record when already over (so retries don't extend the window forever).
 */
export function rateOk(
  name: string,
  key: string,
  max: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const b = bucket(name);
  const k = key || "unknown";
  // Cross-site traffic is rare when honest (see abuseKey): never a second full quota.
  if (k.startsWith("cross:")) max = Math.ceil(max / 4);
  if (!b.has(k) && b.size >= 16_384) {
    for (const [entry, times] of b) {
      if (now - (times.at(-1) ?? 0) >= windowMs) b.delete(entry);
    }
    if (b.size >= 16_384) return false;
  }
  const prev = (b.get(k) ?? []).filter((t) => now - t < windowMs);
  if (prev.length >= max) {
    b.set(k, prev);
    return false;
  }
  prev.push(now);
  b.set(k, prev);
  return true;
}

/** Test helper */
export function resetRateLimits(name?: string) {
  if (name) buckets.delete(name);
  else buckets.clear();
}

/** Presets used by HTTP + WS flood guards. */
export const FLOOD = {
  /** All /api/* except health, signed OTA, Stripe webhook */
  httpApi: { name: "http_api", max: 180, windowMs: 60_000 },
  /** Auth / bootstrap / magic-link style paths */
  httpAuth: { name: "http_auth", max: 30, windowMs: 60_000 },
  /** Billing checkout/portal + nudge */
  httpMutate: { name: "http_mutate", max: 40, windowMs: 60_000 },
  /** Authenticated support reports (per account) */
  supportReport: { name: "support_report", max: 5, windowMs: 60 * 60_000 },
  /** New WebSocket upgrades to /ws */
  wsConnect: { name: "ws_connect", max: 40, windowMs: 60_000 },
  /** session.hello per IP */
  wsHello: { name: "ws_hello", max: 30, windowMs: 60_000 },
  wsPtt: { name: "ws_ptt", max: 30, windowMs: 60_000 },
  /** JSON control frames per connection (binary audio excluded) */
  wsText: { name: "ws_text", max: 120, windowMs: 10_000 },
} as const;
