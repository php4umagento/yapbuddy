import type { Persona } from "@yapbuddy/protocol";
import { pickSpeak, speakLang } from "../voice/speakLang.js";
import { blockedTargetReason, type LookupFn } from "./outboundSpeech.js";
import type { AgentChannel, AgentProviderId, AgentTurnResult, AgentUserProfile } from "./types.js";

type RunsOpts = {
  baseUrl: string;
  token?: string | null;
  /** Account-supplied URL: loopback / private hosts are refused unless WEBHOOK_ALLOW_PRIVATE=1. */
  allowPrivate?: boolean;
  fetchImpl?: typeof fetch;
  lookup?: LookupFn;
  /** Test seam for polling backoff. */
  sleep?: (ms: number) => Promise<void>;
  /** Overall budget for POST + poll (ms). */
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 45_000;
const POLL_MS = 500;

/** Flexible speak parse — Kai sync body + stock Hermes run `output`. */
export function parseSpeak(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const d = data as {
    speak?: unknown;
    reply?: unknown;
    text?: unknown;
    output?: unknown;
    result?: { speak?: unknown; output?: unknown };
  };
  const pick = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return (
    pick(d.speak) ||
    pick(d.result?.speak) ||
    pick(d.output) ||
    pick(d.result?.output) ||
    pick(d.reply) ||
    pick(d.text)
  );
}

type RunCreateBody = {
  run_id?: unknown;
  status?: unknown;
  speak?: unknown;
  output?: unknown;
  reply?: unknown;
  text?: unknown;
  result?: { speak?: unknown; output?: unknown };
};

function runIdOf(data: RunCreateBody): string {
  return typeof data.run_id === "string" ? data.run_id.trim() : "";
}

function isTerminalStatus(status: unknown): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted"
  );
}

function isInFlightStatus(status: unknown): boolean {
  return (
    status === "started" ||
    status === "running" ||
    status === "queued" ||
    status === "pending" ||
    status === "in_progress" ||
    status === "unknown"
  );
}

/**
 * Hermes-shaped channel: POST /v1/runs.
 * - Kai / sync relays: 2xx body with `{ speak }`.
 * - Stock Hermes Agent: 202 `{ run_id, status }` → poll GET /v1/runs/{id} until `output` / terminal.
 * - Hermes-only fallback: POST /v1/chat/completions if Runs is missing (404/405).
 */
export function createHermesChannel(opts: RunsOpts): AgentChannel {
  return createRunsChannel("hermes", opts);
}

/**
 * OpenClaw two-way pull: same `/v1/runs` contract (sync speak or async poll).
 * Stock OpenClaw still needs a gateway HTTP shim for this path.
 */
export function createOpenClawChannel(opts: RunsOpts): AgentChannel {
  return createRunsChannel("openclaw", opts);
}

function createRunsChannel(
  id: Extract<AgentProviderId, "hermes" | "openclaw">,
  opts: RunsOpts,
): AgentChannel {
  const base = opts.baseUrl.replace(/\/$/, "");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    id,
    configured: true,
    async completeTurn({ transcript, persona, profile }): Promise<AgentTurnResult> {
      const task = voiceShapedTask(transcript, persona, profile);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json",
      };
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

      try {
        const url = new URL(`${base}/v1/runs`);
        const blocked = opts.allowPrivate ? null : await blockedTargetReason(url, opts.lookup);
        if (blocked) {
          console.warn(JSON.stringify({ msg: `${id}_url_blocked`, reason: blocked }));
          return { replyText: agentDownLine(persona, id), source: "fallback" };
        }

        const deadline = Date.now() + timeoutMs;
        const res = await fetchImpl(url.toString(), {
          method: "POST",
          redirect: "manual",
          headers,
          body: JSON.stringify({
            // Stock Hermes Runs API
            input: transcript,
            instructions: task,
            // Kai / YapBuddy sync relays
            task,
            voice: true,
            max_speak_sentences: 2,
            language: persona.speakingLanguage,
            profile: profile ?? null,
          }),
          signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
        });

        // Hermes-only: Runs route missing → OpenAI-compatible chat completions.
        if (id === "hermes" && (res.status === 404 || res.status === 405)) {
          return chatCompletionsFallback({
            base,
            headers,
            task,
            transcript,
            persona,
            fetchImpl,
            deadline,
          });
        }

        if (!res.ok) {
          const body = await res.text().catch(() => "");
          console.warn(
            JSON.stringify({
              msg: `${id}_run_failed`,
              status: res.status,
              body: body.slice(0, 200),
            }),
          );
          if (id === "hermes" && res.status >= 500) {
            const viaChat = await chatCompletionsFallback({
              base,
              headers,
              task,
              transcript,
              persona,
              fetchImpl,
              deadline,
            });
            if (viaChat.source === "hermes") return viaChat;
          }
          return { replyText: agentDownLine(persona, id), source: "fallback" };
        }

        const created = (await res.json()) as RunCreateBody;
        const immediate = parseSpeak(created);
        if (immediate) {
          return { replyText: immediate.slice(0, 500), source: id };
        }

        const runId = runIdOf(created);
        if (runId && (res.status === 202 || isInFlightStatus(created.status) || !created.status)) {
          const polled = await pollRun({
            base,
            runId,
            headers,
            fetchImpl,
            sleep,
            deadline,
            id,
          });
          if (polled.kind === "speak") {
            return { replyText: polled.text.slice(0, 500), source: id };
          }
          if (polled.kind === "empty") {
            return { replyText: agentEmptyLine(persona), source: "fallback" };
          }
          return { replyText: agentDownLine(persona, id), source: "fallback" };
        }

        return { replyText: agentEmptyLine(persona), source: "fallback" };
      } catch (err) {
        console.warn(JSON.stringify({ msg: `${id}_run_error`, error: String(err) }));
        return { replyText: agentDownLine(persona, id), source: "fallback" };
      }
    },
  };
}

async function pollRun(opts: {
  base: string;
  runId: string;
  headers: Record<string, string>;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  deadline: number;
  id: string;
}): Promise<{ kind: "speak"; text: string } | { kind: "empty" } | { kind: "down" }> {
  const { base, runId, headers, fetchImpl, sleep, deadline, id } = opts;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const remaining = deadline - Date.now();
    if (remaining < 200) break;
    try {
      const res = await fetchImpl(`${base}/v1/runs/${encodeURIComponent(runId)}`, {
        method: "GET",
        redirect: "manual",
        headers: { Accept: "application/json", ...authOnly(headers) },
        signal: AbortSignal.timeout(Math.min(10_000, remaining)),
      });
      if (!res.ok) {
        console.warn(JSON.stringify({ msg: `${id}_run_poll_failed`, status: res.status, runId }));
        if (res.status === 404) return { kind: "down" };
        continue;
      }
      const data = (await res.json()) as RunCreateBody;
      const speak = parseSpeak(data);
      if (speak) return { kind: "speak", text: speak };
      if (isTerminalStatus(data.status)) {
        console.warn(JSON.stringify({ msg: `${id}_run_terminal_empty`, status: data.status, runId }));
        return data.status === "completed" ? { kind: "empty" } : { kind: "down" };
      }
    } catch (err) {
      console.warn(JSON.stringify({ msg: `${id}_run_poll_error`, runId, error: String(err) }));
    }
  }
  console.warn(JSON.stringify({ msg: `${id}_run_poll_timeout`, runId }));
  return { kind: "down" };
}

function authOnly(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (headers.Authorization) out.Authorization = headers.Authorization;
  return out;
}

async function chatCompletionsFallback(opts: {
  base: string;
  headers: Record<string, string>;
  task: string;
  transcript: string;
  persona: Persona;
  fetchImpl: typeof fetch;
  deadline: number;
}): Promise<AgentTurnResult> {
  const { base, headers, task, transcript, persona, fetchImpl, deadline } = opts;
  const remaining = deadline - Date.now();
  if (remaining < 500) {
    return { replyText: agentDownLine(persona, "hermes"), source: "fallback" };
  }
  try {
    const res = await fetchImpl(`${base}/v1/chat/completions`, {
      method: "POST",
      redirect: "manual",
      headers,
      body: JSON.stringify({
        model: "hermes-agent",
        messages: [
          { role: "system", content: task },
          { role: "user", content: transcript },
        ],
      }),
      signal: AbortSignal.timeout(remaining),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(
        JSON.stringify({
          msg: "hermes_chat_fallback_failed",
          status: res.status,
          body: body.slice(0, 200),
        }),
      );
      return { replyText: agentDownLine(persona, "hermes"), source: "fallback" };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    const speak = typeof content === "string" ? content.trim() : "";
    if (!speak) return { replyText: agentEmptyLine(persona), source: "fallback" };
    return { replyText: speak.slice(0, 500), source: "hermes" };
  } catch (err) {
    console.warn(JSON.stringify({ msg: "hermes_chat_fallback_error", error: String(err) }));
    return { replyText: agentDownLine(persona, "hermes"), source: "fallback" };
  }
}

function profileLine(profile: AgentUserProfile): string {
  const bits = [
    profile.name ? `name=${profile.name}` : "",
    profile.homeCity ? `city=${profile.homeCity}` : "",
    profile.likes ? `likes=${profile.likes}` : "",
    profile.dislikes ? `dislikes=${profile.dislikes}` : "",
  ].filter(Boolean);
  return bits.length ? `User profile: ${bits.join("; ")}.` : "";
}

export function voiceShapedTask(
  transcript: string,
  persona: Persona,
  profile?: AgentUserProfile,
): string {
  const prof = profile ? profileLine(profile) : "";
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en:
      `Answer briefly for spoken voice (max 2 sentences) as buddy ${persona.displayName}. ` +
      `${prof} User said: ${transcript}`,
    pl:
      `Odpowiedz krótko na głos (max 2 zdania) jako buddy ${persona.displayName}. ` +
      `${prof} Pytanie użytkownika: ${transcript}`,
    fr:
      `Réponds brièvement à voix haute (max 2 phrases) en tant que buddy ${persona.displayName}. ` +
      `${prof} L'utilisateur a dit : ${transcript}`,
    es:
      `Responde breve para voz (máx 2 oraciones) como buddy ${persona.displayName}. ` +
      `${prof} El usuario dijo: ${transcript}`,
    hi:
      `बडी ${persona.displayName} की तरह संक्षेप में बोलो (अधिकतम 2 वाक्य)। ` +
      `${prof} यूज़र ने कहा: ${transcript}`,
  });
}

const PROVIDER_LABEL: Record<AgentProviderId, string> = {
  hermes: "Hermes",
  openclaw: "OpenClaw",
  pipedream: "Pipedream",
  webhook: "webhook",
};

export function agentDownLine(persona: Persona, id: AgentProviderId): string {
  const name = PROVIDER_LABEL[id];
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en: `Agent isn't answering. Switch back to buddy mode or check ${name}.`,
    pl: `Agent nie odbiera. Wróć do trybu buddy albo sprawdź ${name}.`,
    fr: `L'agent ne répond pas. Repasse en mode buddy ou vérifie ${name}.`,
    es: `El agente no contesta. Vuelve a modo buddy o revisa ${name}.`,
  });
}

export function agentEmptyLine(persona: Persona): string {
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en: "Agent came back empty. Try again.",
    pl: "Agent wrócił pusty. Spróbuj inaczej.",
    fr: "L'agent a renvoyé vide. Réessaie.",
    es: "El agente volvió vacío. Intenta de nuevo.",
  });
}
