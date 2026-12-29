import { PROTOCOL_VERSION, type ServerMessage } from "@yapbuddy/protocol";
import { stripAudioTags } from "../voice/deslop.js";

/** Strip emoji / emotags so captions stay clean on a tiny screen. */
export function scrubCaptionText(text: string): string {
  return stripAudioTags(
    text
      .replace(/\p{Extended_Pictographic}/gu, "")
      .replace(/[\uFE0F\u200D]/g, "")
      .replace(/\s{2,}/g, " ")
      .trim(),
  );
}

/**
 * Split reply into short subtitle lines.
 * Prefer breaks at punctuation, then words — reads better when paced to speech.
 */
/**
 * Default ~44 chars ≈ two wrap rows on Stick (135px / latin12) — fewer flips than
 * 28-char lines, still readable without pixel-scrolling the slow LCD.
 * captionHeavy (~3 rows) can take ~66.
 */
export function captionMaxLenForUiTheme(uiTheme?: string): number {
  return uiTheme === "captionHeavy" ? 66 : 44;
}

export function captionChunks(text: string, maxLen = 44): string[] {
  const clean = scrubCaptionText(text);
  if (!clean) return [];

  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  const lines: string[] = [];

  for (const sentence of sentences) {
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length > maxLen && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = next;
      }
    }
    if (cur) lines.push(cur);
  }

  return lines;
}

/** Hold time per line, weighted by character length, summing to durationMs. */
export function captionHoldMs(lines: string[], durationMs: number): number[] {
  if (!lines.length) return [];
  if (lines.length === 1) return [durationMs];
  const weights = lines.map((l) => Math.max(1, l.length));
  const total = weights.reduce((a, b) => a + b, 0);
  const holds = weights.map((w) => Math.round((durationMs * w) / total));
  // Fix rounding so the sum matches audio length.
  const drift = durationMs - holds.reduce((a, b) => a + b, 0);
  holds[holds.length - 1] = Math.max(80, holds[holds.length - 1]! + drift);
  // Minimum readable dwell so lines don't flash on short clips.
  for (let i = 0; i < holds.length; i++) {
    holds[i] = Math.max(220, holds[i]!);
  }
  const sum = holds.reduce((a, b) => a + b, 0);
  if (sum > durationMs && durationMs > 0) {
    const scale = durationMs / sum;
    for (let i = 0; i < holds.length; i++) {
      holds[i] = Math.max(120, Math.round(holds[i]! * scale));
    }
    const drift2 = durationMs - holds.reduce((a, b) => a + b, 0);
    holds[holds.length - 1] = Math.max(120, holds[holds.length - 1]! + drift2);
  }
  return holds;
}

export async function streamCaptions(
  text: string,
  send: (msg: ServerMessage) => void,
  opts?: { durationMs?: number; uiTheme?: string },
): Promise<void> {
  const lines = captionChunks(text, captionMaxLenForUiTheme(opts?.uiTheme));
  if (!lines.length) return;

  // Pace subtitles to spoken audio; fall back to ~chars-at-speech-rate.
  const durationMs =
    opts?.durationMs ?? Math.max(1200, scrubCaptionText(text).length * 55);

  const holds = captionHoldMs(lines, durationMs);
  for (let i = 0; i < lines.length; i++) {
    send({
      v: PROTOCOL_VERSION,
      type: "caption.line",
      text: lines[i]!,
      index: i,
      total: lines.length,
    });
    await new Promise((r) => setTimeout(r, holds[i] ?? 400));
  }
}
