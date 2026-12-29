import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Spoken / character product name (space). One-word YapBuddy is the same brand. */
export const PRODUCT_NAME = "Yap Buddy";

const NEWS_ASK =
  /(?<!\p{L})(what(?:'s| is| are)?\s+(?:new|changed|the (?:latest )?(?:changes|updates|changelog))|recent (?:changes|updates|changelog)|any (?:updates|changes)|changelog|release notes|co (?:nowego|się zmieniło)|jakie (?:nowości|zmiany)|quoi de neuf|nouveautés|qué hay de nuevo|novedades|क्या नया|नया क्या)/iu;

const PRODUCT_ASK =
  /(?<!\p{L})(yap\s*buddy|what is this (?:app|product|thing)|who (?:made|built) you|what(?:'s| is) yap)/iu;

export function isProductNewsAsk(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 4) return false;
  return NEWS_ASK.test(t) || PRODUCT_ASK.test(t);
}

/** Always-on identity crumb so every turn knows the product. */
export function productIdentityLine(): string {
  return (
    `Product: you are part of ${PRODUCT_NAME} (also written YapBuddy) — a pocket AI character on a Stick and in the browser, not a generic chatbot brand. ` +
    `When naming the product, prefer saying "${PRODUCT_NAME}".`
  );
}

let cachedBrief: { at: number; text: string } | null = null;
const CACHE_MS = 60_000;

function changelogCandidates(): string[] {
  const cwd = process.cwd();
  return [
    join(cwd, "CHANGELOG.md"),
    join(cwd, "..", "..", "CHANGELOG.md"),
    join(cwd, "..", "CHANGELOG.md"),
    "/app/CHANGELOG.md",
  ];
}

function readChangelog(): string | null {
  for (const p of changelogCandidates()) {
    if (existsSync(p)) {
      try {
        return readFileSync(p, "utf8");
      } catch {
        /* try next */
      }
    }
  }
  return null;
}

/** Strip markdown noise from a changelog bullet for the LLM. */
function cleanBullet(line: string): string {
  return line
    .replace(/^\s*[-*]\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pull a short spoken-friendly brief from CHANGELOG.md (Unreleased + latest section).
 * Cached briefly so desk edits show up without restart spam.
 */
export function recentChangesBrief(maxBullets = 10): string {
  const now = Date.now();
  if (cachedBrief && now - cachedBrief.at < CACHE_MS) return cachedBrief.text;

  const raw = readChangelog();
  if (!raw) {
    const fallback =
      `${PRODUCT_NAME} recent work (built-in summary; CHANGELOG.md not on disk): ` +
      "sing on demand with short original [sings] lines; Stick shake talk; OTA speak-before-update; " +
      "Hermes/OpenClaw/Pipedream brains; memory + ledgers.";
    cachedBrief = { at: now, text: fallback };
    return fallback;
  }

  const lines = raw.split(/\r?\n/);
  const bullets: string[] = [];
  let inUseful = false;
  let sections = 0;

  for (const line of lines) {
    if (/^##\s+\[/.test(line) || /^##\s+Unreleased/i.test(line)) {
      inUseful = true;
      sections += 1;
      if (sections > 2) break; // Unreleased + one shipped block is enough
      const title = line.replace(/^##\s+/, "").replace(/\[|\]/g, "").trim();
      if (title && !/^Unreleased$/i.test(title)) {
        bullets.push(`(shipped ${title.split(/[:—]/)[0]!.trim()})`);
      }
      continue;
    }
    if (!inUseful) continue;
    if (/^##\s+/.test(line)) break;
    if (/^\s*[-*]\s+/.test(line)) {
      const b = cleanBullet(line);
      if (b.length >= 12 && !/locked(?: —|:) hear samples/i.test(b)) bullets.push(b);
      if (bullets.length >= maxBullets + 2) break;
    }
  }

  const picked = bullets.filter((b) => !b.startsWith("(shipped")).slice(0, maxBullets);
  const shippedTag = bullets.find((b) => b.startsWith("(shipped"));
  const body = picked.length
    ? picked.join("; ")
    : "small Stick and Talk polish — see CHANGELOG for detail";

  const text =
    `${PRODUCT_NAME} recent changes (from the product changelog — answer in character, 1–3 short highlights, no dump): ` +
    (shippedTag ? `${shippedTag} ` : "") +
    body;

  cachedBrief = { at: now, text };
  return text;
}

/** System block when the user asks what's new / about Yap Buddy. */
export function productNewsBlock(): string {
  return [
    `PRODUCT NEWS (user asked about ${PRODUCT_NAME} / recent changes — answer in character):`,
    recentChangesBrief(),
    `Name the product "${PRODUCT_NAME}" when it fits. Stay brief; invite them to try one new thing (sing, shake, Hermes) if natural.`,
    "Do not invent features that are not in the brief. Do not recite version numbers unless asked.",
  ].join(" ");
}

/** Test helper — clear parse cache. */
export function clearProductKnowledgeCache(): void {
  cachedBrief = null;
}
