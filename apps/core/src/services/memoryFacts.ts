/**
 * Cheap fact extraction for cross-session memory (no LLM round-trip).
 * Merges into memory_brief so the buddy remembers names, places, prefs.
 */

import { containsSensitiveData, redactSensitiveText } from "../voice/sensitiveData.js";

export const FACT_KEYS = ["name", "lives", "people", "likes", "dislikes", "works"] as const;
export type FactKey = (typeof FACT_KEYS)[number];

const FACT_KEY_SET = new Set<string>(FACT_KEYS);

/** Words that follow "I'm / I am" but are not names. */
const NOT_A_NAME = new Set(
  [
    "a",
    "an",
    "the",
    "not",
    "just",
    "still",
    "also",
    "here",
    "home",
    "back",
    "fine",
    "good",
    "okay",
    "ok",
    "well",
    "sorry",
    "late",
    "busy",
    "tired",
    "hungry",
    "ready",
    "going",
    "coming",
    "trying",
    "looking",
    "hello",
    "hi",
    "hey",
    "feeling",
    "thinking",
    "working",
    "calling",
    "asking",
    "done",
    "up",
    "out",
    "in",
    "on",
    "at",
    "so",
    "very",
    "really",
    "quite",
  ].map((w) => w.toLowerCase()),
);

const PATTERNS: Array<{ re: RegExp; key: FactKey }> = [
  {
    re: /\b(?:my name is|i'?m|i am|nazywam się|jestem|je m'appelle|je suis)\s+([A-ZÀ-ÖØ-öø-ÿ][\p{L}'-]{1,40})/iu,
    key: "name",
  },
  {
    re: /\b(?:i live in|i'?m in|i am in|mieszkam w|jestem w|j'habite (?:à|a|au|en)|je vis (?:à|a|au|en))\s+([A-ZÀ-ÖØ-öø-ÿ][\p{L}\s.'-]{1,60})/iu,
    key: "lives",
  },
  {
    re: /\b(?:my (?:dog|cat|partner|wife|husband|kid|kids|son|daughter)(?:'s name)? is|mam na imię)\s+([A-ZÀ-ÖØ-öø-ÿ][\p{L}'-]{1,40})/iu,
    key: "people",
  },
  {
    re: /\b(?:i (?:prefer|like|love)|lubię|kocham|j'aime|j'adore)\s+(.{3,60}?)(?:[.!?]|$)/iu,
    key: "likes",
  },
  {
    re: /\b(?:i (?:hate|dislike|don't like|do not like)|nie lubię|je (?:déteste|n'aime pas))\s+(.{3,60}?)(?:[.!?]|$)/iu,
    key: "dislikes",
  },
  {
    re: /\b(?:i work (?:at|for|in)|pracuję (?:w|dla|u)|je travaille (?:à|chez|pour|au|en))\s+(.{2,60}?)(?:[.!?]|$)/iu,
    key: "works",
  },
];

function cleanValue(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").replace(/[.,;:!?]+$/g, "").slice(0, 80);
}

function isPlausibleName(value: string): boolean {
  const first = value.split(/\s+/)[0]?.toLowerCase() ?? "";
  if (!first || NOT_A_NAME.has(first)) return false;
  if (/^[a-zà-öø-ÿ]+$/u.test(value) && value.length < 3) return false;
  return true;
}

export function extractFacts(userText: string): Array<{ key: FactKey; value: string }> {
  const out: Array<{ key: FactKey; value: string }> = [];
  const t = userText.trim();
  if (t.length < 4) return out;
  for (const { re, key } of PATTERNS) {
    const m = t.match(re);
    if (!m?.[1]) continue;
    const value = cleanValue(redactSensitiveText(m[1]));
    if (value.length < 2 || value.includes("[redacted]")) continue;
    if (containsSensitiveData(value)) continue;
    if (key === "name" && !isPlausibleName(value)) continue;
    out.push({ key, value });
  }
  return out;
}

/** Structured `key: value` pairs from a brief (ignores dialogue residue). */
export function parseBriefFacts(brief: string): Partial<Record<FactKey, string>> {
  const out: Partial<Record<FactKey, string>> = {};
  for (const line of brief.split(/\s*·\s*/)) {
    const m = line.trim().match(/^([a-z]+):\s*(.+)$/i);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    if (!FACT_KEY_SET.has(key)) continue;
    out[key as FactKey] = m[2]!.trim();
  }
  return out;
}

/** Non-fact residue left in the brief (dialogue summaries, free text). */
export function briefResidue(brief: string): string {
  return brief
    .split(/\s*·\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((line) => {
      const m = line.match(/^([a-z]+):/i);
      return !(m && FACT_KEY_SET.has(m[1]!.toLowerCase()));
    })
    .join(" · ");
}

/** Rebuild brief from editable facts + optional residue (Account Memory panel). */
export function briefFromFacts(
  facts: Partial<Record<FactKey, string>>,
  residue = "",
  maxLen = 1200,
): string {
  const factLines = FACT_KEYS.filter((k) => facts[k]?.trim()).map(
    (k) => `${k}: ${facts[k]!.trim()}`,
  );
  const other = residue
    .split(/\s*·\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((line) => {
      const m = line.match(/^([a-z]+):/i);
      return !(m && FACT_KEY_SET.has(m[1]!.toLowerCase()));
    });
  return preferFactsThenRest(factLines, other, maxLen);
}

/** Merge fact lines into brief; replaces same-key lines, keeps other text. */
export function mergeFactsIntoBrief(
  existing: string,
  facts: Array<{ key: string; value: string }>,
  maxLen = 1200,
): string {
  if (!facts.length) return existing;
  const lines = existing
    .split(/\s*·\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const byKey = new Map<string, string>();
  const other: string[] = [];
  for (const line of lines) {
    const m = line.match(/^([a-z]+):\s*(.+)$/i);
    if (m && FACT_KEY_SET.has(m[1]!.toLowerCase())) byKey.set(m[1]!.toLowerCase(), m[2]!.trim());
    else other.push(line);
  }
  for (const f of facts) {
    if (FACT_KEY_SET.has(f.key)) byKey.set(f.key, f.value);
  }
  const factLines = [...byKey.entries()].map(([k, v]) => `${k}: ${v}`);
  return preferFactsThenRest(factLines, other, maxLen);
}

/**
 * Keep the tail of `rest` within `budget` without starting mid-segment or mid-word.
 * Blind `slice(-n)` produced captions like "e rozkręcił absurdu…" that poisoned replies.
 */
export function tailWithinBudget(rest: string, budget: number): string {
  if (budget <= 0) return "";
  if (rest.length <= budget) return rest;
  let sliced = rest.slice(-budget);
  const sepAt = sliced.indexOf(" · ");
  if (sepAt >= 0 && sepAt < Math.floor(budget * 0.55)) {
    sliced = sliced.slice(sepAt + 3);
  } else {
    const sp = sliced.search(/\s/);
    if (sp > 0 && sp < 48) sliced = sliced.slice(sp + 1);
  }
  // Drop a leading orphan if we still start mid-token (no capital / digit / fact key).
  if (sliced && !/^([A-Z0-9Á-ÖØ-Þ]|User:|Buddy:|[a-z]+:\s)/u.test(sliced)) {
    const next = sliced.search(/\s·\s|\s/);
    if (next >= 0 && next < 40) sliced = sliced.slice(next).replace(/^\s·\s*/, "").trim();
  }
  return sliced.trim();
}

/**
 * Keep durable fact lines at the front; truncate dialogue / other residue first
 * so compaction never drops `name:` / `lives:` when the brief hits the cap.
 */
export function preferFactsThenRest(factLines: string[], other: string[], maxLen: number): string {
  const facts = factLines.filter(Boolean).join(" · ");
  const rest = other.filter(Boolean).join(" · ");
  if (!facts) return tailWithinBudget(rest, maxLen);
  if (!rest) return facts.slice(0, maxLen);
  const sep = " · ";
  const budget = maxLen - facts.length - sep.length;
  if (budget <= 0) return facts.slice(0, maxLen);
  const tail = tailWithinBudget(rest, budget);
  return tail ? `${facts}${sep}${tail}` : facts;
}

/** Fold older turns into brief while preserving structured facts. */
export function foldTurnsIntoBrief(
  existing: string,
  older: Array<{ role: string; text: string }>,
  maxLen = 1200,
): string {
  const facts = parseBriefFacts(existing);
  const factLines = FACT_KEYS.filter((k) => facts[k]).map((k) => `${k}: ${facts[k]}`);
  const otherExisting = existing
    .split(/\s*·\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((line) => {
      const m = line.match(/^([a-z]+):/i);
      return !(m && FACT_KEY_SET.has(m[1]!.toLowerCase()));
    });
  const dialogue = older.map((t) => `${t.role === "user" ? "User" : "Buddy"}: ${t.text.slice(0, 160)}`);
  return preferFactsThenRest(factLines, [...otherExisting, ...dialogue], maxLen);
}
