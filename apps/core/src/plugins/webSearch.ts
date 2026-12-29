import { isFrench, isPolish } from "@yapbuddy/protocol";
import type { BuddyPlugin } from "@yapbuddy/plugin-sdk";
import { speakLang } from "../voice/speakLang.js";

export type WebSearchHit = {
  title: string;
  link: string;
  snippet: string;
};

/** Append today's calendar date so Serper ranks live fixtures/news correctly. */
export function enrichSearchQuery(query: string, now = new Date()): string {
  const q = query.trim().slice(0, 160);
  if (!q) return q;
  const day = now.getUTCDate();
  const year = now.getUTCFullYear();
  const monthEn = now.toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const stamp = `${day} ${monthEn} ${year}`;
  if (q.toLowerCase().includes(String(year)) && q.toLowerCase().includes(monthEn.toLowerCase())) {
    return q;
  }
  return `${q} ${stamp}`.slice(0, 200);
}

function searchDateLabel(now = new Date()): string {
  return now.toLocaleString("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Serper.dev Google search — read-only, no approval. */
export function createWebSearchPlugin(apiKey: string): BuddyPlugin {
  return {
    id: "web_search",
    capabilities: ["read"],
    tools: [
      {
        name: "web_search",
        description:
          "Search the live web for fixtures, who is playing, scores, news, prices, or time-sensitive facts. Pass a short query with team/entity names; the server adds today's date.",
        sideEffect: "read",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (team/entity names + intent)" },
          },
          required: ["query"],
        },
      },
    ],
    async execute(toolName, args) {
      if (toolName !== "web_search") throw new Error(`unknown tool ${toolName}`);
      const raw = String(args.query ?? "").trim().slice(0, 200);
      if (!raw) return { error: "empty_query", results: [] as WebSearchHit[] };
      const lang = speakLang(String(args.lang ?? "en-GB"));
      const pl = isPolish(lang);
      const fr = isFrench(lang);
      const query = pl || fr ? raw : enrichSearchQuery(raw);
      const hits = await serperSearch(
        apiKey,
        query,
        pl ? { gl: "pl", hl: "pl" } : fr ? { gl: "fr", hl: "fr" } : {},
      );
      return { query, results: hits };
    },
  };
}

export async function serperSearch(
  apiKey: string,
  query: string,
  locale: { gl?: string; hl?: string } = {},
): Promise<WebSearchHit[]> {
  const [searchRes, newsRes] = await Promise.all([
    serperPost(apiKey, "search", { q: query, num: 5, ...locale }),
    serperPost(apiKey, "news", { q: query, num: 3, ...locale }),
  ]);

  const hits: WebSearchHit[] = [];
  const seen = new Set<string>();

  const push = (title?: string, link?: string, snippet?: string) => {
    if (!title) return;
    const key = `${title}|${link ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ title, link: link ?? "", snippet: snippet ?? "" });
  };

  const searchJson = searchRes as {
    organic?: Array<{ title?: string; link?: string; snippet?: string }>;
    answerBox?: { answer?: string; snippet?: string; title?: string };
  };
  if (searchJson.answerBox?.answer || searchJson.answerBox?.snippet) {
    push(
      searchJson.answerBox.title || "Answer",
      "",
      searchJson.answerBox.answer || searchJson.answerBox.snippet || "",
    );
  }
  for (const row of searchJson.organic ?? []) {
    push(row.title, row.link, row.snippet);
    if (hits.length >= 6) break;
  }
  for (const row of (newsRes as { news?: Array<{ title?: string; link?: string; snippet?: string }> })
    .news ?? []) {
    push(row.title, row.link, row.snippet);
    if (hits.length >= 8) break;
  }
  return hits;
}

/** News-only Serper hits — for spoken daily briefs (organic titles sound awful aloud). */
export async function serperNews(
  apiKey: string,
  query: string,
  locale: { gl?: string; hl?: string } = {},
): Promise<WebSearchHit[]> {
  const newsRes = (await serperPost(apiKey, "news", { q: query, num: 6, ...locale })) as {
    news?: Array<{ title?: string; link?: string; snippet?: string }>;
  };
  const hits: WebSearchHit[] = [];
  const seen = new Set<string>();
  for (const row of newsRes.news ?? []) {
    const title = row.title?.trim();
    if (!title) continue;
    const key = `${title}|${row.link ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ title, link: row.link ?? "", snippet: row.snippet ?? "" });
  }
  return hits;
}

/** Strip publisher suffixes / clickbait junk so TTS doesn't read "| CNN" aloud. */
export function cleanNewsTitleForSpeech(title: string, maxLen = 110): string {
  let t = title.replace(/\s+/g, " ").trim();
  t = t.replace(/\s*[|·•]\s*[^|·•]{1,48}$/u, "");
  t = t.replace(
    /\s+[-–—]\s+(?:BBC(?:\s+News)?|CNN|Reuters|AP|Associated Press|Sky(?:\s+News)?|The Guardian|Guardian|NYT|New York Times|Fox(?:\s+News)?|NBC|ABC|CBS|Politico|Bloomberg|Al Jazeera|NPR|FT|Financial Times|Washington Post|WSJ|Wall Street Journal|CNBC|USA Today|Daily Mail|Telegraph|Independent|WP)\.?$/i,
    "",
  );
  t = t.replace(/\s*[.…]{2,}\s*$/u, "").trim();
  if (t.length > maxLen) {
    t = `${t.slice(0, maxLen - 1).replace(/\s+\S*$/, "").trim()}…`;
  }
  return t;
}

async function serperPost(
  apiKey: string,
  path: "search" | "news",
  body: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`https://google.serper.dev/${path}`, {
    method: "POST",
    headers: {
      "X-API-KEY": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`serper_${path}_${res.status}:${text.slice(0, 200)}`);
  }
  return res.json();
}

/** Compact text for the LLM (not for reading aloud raw). */
export function formatSearchResultsForLlm(
  query: string,
  hits: WebSearchHit[],
  now = new Date(),
): string {
  const today = searchDateLabel(now);
  if (!hits.length) {
    return `Web search for "${query}" returned no results. Today is ${today}. Say you could not verify.`;
  }
  const lines = hits.map((h, i) => {
    const snip = h.snippet.replace(/\s+/g, " ").trim().slice(0, 280);
    return `${i + 1}. ${h.title}${snip ? ` — ${snip}` : ""}${h.link ? ` (${h.link})` : ""}`;
  });
  return [
    `Today is ${today} (UTC).`,
    `Web search results for "${query}":`,
    lines.join("\n"),
    "Answer only from these results. Prefer items that match today's date/fixture; older match reports are stale. If results conflict, say so briefly.",
    "Speak a short summary only — do not read long lists, squads, or full result dumps aloud.",
  ].join("\n");
}
