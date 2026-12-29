/** Hard ceiling for spoken replies (TTS + tiny screen). */
export const SPOKEN_MAX_CHARS = 360;
export const SPOKEN_MAX_SENTENCES = 3;

/** ElevenLabs audio tags — keep for TTS, strip for captions / memory display. */
export function stripAudioTags(input: string): string {
  return input
    .replace(/\[[^\]]{1,40}\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .trim();
}

/**
 * Lightweight speech deslop — inspired by dsh-deslop / slop-chop hard rules.
 * Keeps ElevenLabs audio tags ([sighs], [laughs], …) for TTS.
 * Deterministic post-pass before TTS. No model rewrite.
 */
export function deslopSpeech(
  input: string,
  opts?: { maxChars?: number; maxSentences?: number },
): string {
  let text = input.trim();
  if (!text) return text;

  // Em/en dashes → commas or plain hyphens (spoken-friendly).
  text = text.replace(/\s*[—–]\s*/g, ", ");
  text = text.replace(/\s+-\s+/g, ", ");

  // Curly quotes → straight.
  text = text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

  // Common LLM chat fluff (line or clause).
  text = text.replace(/^(sure[,!]?\s+|absolutely[,!]?\s+|of course[,!]?\s+)/i, "");
  text = text.replace(/\b(great question|hope (that )?helps|let me know if .+)\b[.!?]?/gi, "");
  text = text.replace(/\b(delve into|leverage|utilize|robust|seamless|comprehensive)\b/gi, (m) => {
    const map: Record<string, string> = {
      "delve into": "look at",
      leverage: "use",
      utilize: "use",
      robust: "solid",
      seamless: "smooth",
      comprehensive: "full",
    };
    return map[m.toLowerCase()] ?? m;
  });

  // "It's not X, it's Y" → keep the Y claim when short.
  text = text.replace(/\bit'?s not (?:just )?[^,.]+,\s*it'?s\s+/gi, "It's ");

  // Emoji / pictographs (also scrubbed in captions).
  text = text.replace(/\p{Extended_Pictographic}/gu, "").replace(/[\uFE0F\u200D]/g, "");

  text = text.replace(/\s{2,}/g, " ").replace(/\s+([,.;!?])/g, "$1").trim();
  // Avoid leading comma after strip.
  text = text.replace(/^,\s*/, "");
  return capSpokenReply(text, opts);
}

/**
 * Hard length guard: keep at most N sentences / chars so TTS never drones.
 * Cuts on sentence boundaries when possible.
 */
export function capSpokenReply(
  input: string,
  opts?: { maxChars?: number; maxSentences?: number },
): string {
  const maxChars = opts?.maxChars ?? SPOKEN_MAX_CHARS;
  const maxSentences = opts?.maxSentences ?? SPOKEN_MAX_SENTENCES;
  let text = input.replace(/\s+/g, " ").trim();
  if (!text) return text;

  const parts = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
  const kept = parts
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, maxSentences);
  text = kept.join(" ").trim();

  if (text.length <= maxChars) return text;

  const sliced = text.slice(0, maxChars);
  const boundary = Math.max(
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("! "),
    sliced.lastIndexOf("? "),
    sliced.lastIndexOf(", "),
  );
  if (boundary >= Math.floor(maxChars * 0.45)) {
    return sliced.slice(0, boundary + 1).trim();
  }
  const sp = sliced.lastIndexOf(" ");
  return (sp > 40 ? sliced.slice(0, sp) : sliced).trim();
}
