import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";
import { parseSpeak } from "./hermes.js";
import type { AgentUserProfile } from "./types.js";

/** One-way outbound contract: Stick speech → Core STT → this JSON to the user's URL. */
export type YapBuddySpeechPayload = {
  v: 1;
  type: "yapbuddy.speech";
  accountId: string;
  buddyId: string;
  transcript: string;
  language: string;
  persona: { displayName: string; speakingLanguage: string };
  profile: AgentUserProfile | null;
  ts: string;
};

/** Account → Brain "Test" probe — same shape as speech, marked so receivers can ignore. */
export type YapBuddyTestPayload = Omit<YapBuddySpeechPayload, "type"> & { type: "yapbuddy.test" };

export function yapbuddySpeechPayload(opts: {
  accountId: string;
  buddyId: string;
  transcript: string;
  persona: Persona;
  profile?: AgentUserProfile;
  now?: Date;
}): YapBuddySpeechPayload {
  return {
    v: 1,
    type: "yapbuddy.speech",
    accountId: opts.accountId,
    buddyId: opts.buddyId,
    transcript: opts.transcript,
    language: opts.persona.speakingLanguage,
    persona: {
      displayName: opts.persona.displayName,
      speakingLanguage: opts.persona.speakingLanguage,
    },
    profile: opts.profile ?? null,
    ts: (opts.now ?? new Date()).toISOString(),
  };
}

export function yapbuddyTestPayload(opts: {
  accountId: string;
  buddyId: string;
  persona: Persona;
  now?: Date;
}): YapBuddyTestPayload {
  const base = yapbuddySpeechPayload({
    ...opts,
    transcript: "__yapbuddy_test__",
  });
  return { ...base, type: "yapbuddy.test" };
}

export type LookupFn = (host: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: LookupFn = (host) => dnsLookup(host, { all: true, verbatim: true });

function ipv4Private(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function ipPrivate(ip: string): boolean {
  if (isIP(ip) === 4) return ipv4Private(ip);
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]!);
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    /^fe[89ab]/.test(v6) ||
    v6.startsWith("ff")
  );
}

/**
 * SSRF guard for user webhooks: http(s) only, no loopback / private / link-local.
 * Checks literal IPs and every DNS answer. Returns a reason or null when allowed.
 */
export async function blockedTargetReason(
  url: URL,
  lookup: LookupFn = defaultLookup,
): Promise<"bad_scheme" | "private_address" | "dns_failed" | null> {
  if (url.protocol !== "https:" && url.protocol !== "http:") return "bad_scheme";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return "private_address";
  }
  if (isIP(host)) return ipPrivate(host) ? "private_address" : null;
  let answers: Array<{ address: string }>;
  try {
    answers = await lookup(host);
  } catch {
    return "dns_failed";
  }
  if (!answers.length) return "dns_failed";
  return answers.some((a) => ipPrivate(a.address)) ? "private_address" : null;
}

export type SpeechWebhookResult = {
  ok: boolean;
  status?: number;
  error?: string;
  /** Only when readReply: `{ speak | reply | text }` from a two-way webhook. */
  replyText?: string;
};

/**
 * POST yapbuddy.speech (or .test) JSON. Short timeout; redirects are refused (could hop to a private host).
 * The response body is ignored unless `readReply` (webhook two_way) — one-way never speaks it.
 */
export async function postSpeechWebhook(opts: {
  url: string;
  secret?: string | null;
  payload: YapBuddySpeechPayload | YapBuddyTestPayload;
  allowPrivate: boolean;
  readReply?: boolean;
  /** Default `speech`; Account Test uses `test`. */
  event?: "speech" | "test";
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  lookup?: LookupFn;
}): Promise<SpeechWebhookResult> {
  const raw = opts.url.trim();
  if (!raw) return { ok: false, error: "missing_url" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "invalid_url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "bad_scheme" };
  if (!opts.allowPrivate) {
    const blocked = await blockedTargetReason(url, opts.lookup);
    if (blocked) return { ok: false, error: blocked };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "YapBuddy-Core",
    "X-YapBuddy-Event": opts.event ?? "speech",
  };
  if (opts.secret) headers.Authorization = `Bearer ${opts.secret}`;

  try {
    const res = await (opts.fetchImpl ?? fetch)(url.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify(opts.payload),
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, status: res.status, error: "redirect" };
    }
    if (!res.ok) return { ok: false, status: res.status, error: `http_${res.status}` };
    if (!opts.readReply) {
      void res.body?.cancel().catch(() => undefined);
      return { ok: true, status: res.status };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const replyText = parseSpeak(data);
    return replyText ? { ok: true, status: res.status, replyText } : { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.name === "TimeoutError" ? "timeout" : "network" };
  }
}

export type SpeechAckKind = "sent" | "unreachable" | "missing_url";

/** Local one-liner the buddy says after a one-way delivery — never the remote response. */
export function speechAckLine(persona: Persona, kind: SpeechAckKind): string {
  const lang = speakLang(persona.speakingLanguage);
  if (kind === "sent") {
    return pickSpeak(lang, { en: "Sent.", pl: "Wysłane.", fr: "Envoyé.", es: "Enviado.", hi: "भेज दिया।" });
  }
  if (kind === "missing_url") {
    return pickSpeak(lang, {
      en: "No webhook URL set. Add one on your Account page.",
      pl: "Brak adresu webhooka. Dodaj go na stronie konta.",
      fr: "Pas d'URL de webhook. Ajoute-la dans ton compte.",
      es: "No hay URL de webhook. Agrégala en tu cuenta.",
    });
  }
  return pickSpeak(lang, {
    en: "Couldn't reach your webhook.",
    pl: "Nie mogę dosięgnąć twojego webhooka.",
    fr: "Impossible de joindre ton webhook.",
    es: "No pude contactar tu webhook.",
  });
}
