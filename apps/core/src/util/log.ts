/**
 * Ops log gates — LOG_LEVEL + scrub speech fields unless LOG_SPEECH=1.
 * See docs/TELEMETRY.md.
 */

export type LogLevel = "error" | "warn" | "info" | "debug";

const RANK: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

/** Keys stripped from structured JSON log objects when LOG_SPEECH=0. */
export const SPEECH_LOG_KEYS = new Set([
  "transcript",
  "transcriptPreview",
  "query",
  "replyText",
  "spokenText",
]);

let minLevel: LogLevel = "info";
let allowSpeech = false;
let installed = false;

const originals: Partial<Record<"log" | "info" | "warn" | "error" | "debug", typeof console.log>> =
  {};

export function configureLogging(opts: { level: LogLevel; speech: boolean }): void {
  minLevel = opts.level;
  allowSpeech = opts.speech;
  installConsoleGates();
}

export function loggingConfig(): { level: LogLevel; speech: boolean } {
  return { level: minLevel, speech: allowSpeech };
}

function methodLevel(method: string): LogLevel {
  if (method === "error") return "error";
  if (method === "warn") return "warn";
  if (method === "debug") return "debug";
  return "info"; // log + info
}

function levelAllowed(level: LogLevel): boolean {
  return RANK[level] <= RANK[minLevel];
}

/** Deep-scrub known speech keys from JSON-like values. */
export function scrubSpeechFields<T>(value: T): T {
  if (value == null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((v) => scrubSpeechFields(v)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SPEECH_LOG_KEYS.has(k)) continue;
    out[k] = scrubSpeechFields(v);
  }
  return out as T;
}

function scrubArg(arg: unknown): unknown {
  if (typeof arg === "string") {
    const t = arg.trim();
    if (t.startsWith("{") && t.endsWith("}")) {
      try {
        return JSON.stringify(scrubSpeechFields(JSON.parse(t) as unknown));
      } catch {
        return arg;
      }
    }
    return arg;
  }
  if (arg && typeof arg === "object") return scrubSpeechFields(arg);
  return arg;
}

function installConsoleGates(): void {
  if (installed) return;
  installed = true;
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    originals[method] = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      const level = methodLevel(method);
      if (!levelAllowed(level)) return;
      const out = allowSpeech ? args : args.map(scrubArg);
      originals[method]!(...out);
    };
  }
}

/** Restore originals (tests). */
export function resetLoggingForTests(): void {
  if (!installed) return;
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    if (originals[method]) console[method] = originals[method]!;
  }
  installed = false;
  minLevel = "info";
  allowSpeech = false;
}

export function logJson(
  level: LogLevel,
  fields: Record<string, unknown>,
  method: "log" | "warn" | "error" | "debug" = level === "error" ? "error" : level === "warn" ? "warn" : level === "debug" ? "debug" : "log",
): void {
  if (!levelAllowed(level)) return;
  const body = allowSpeech ? fields : scrubSpeechFields(fields);
  console[method](JSON.stringify(body));
}
