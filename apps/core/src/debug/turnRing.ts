/** In-memory last-N turn timings for local ops (lost on restart). */

export type TurnTimingSample = {
  at: string;
  kind: string;
  clientId: string;
  accountId: string;
  transcriptPreview: string;
  transcriptLen: number;
  replyLen: number;
  peak: number | null;
  audioInBytes: number | null;
  audioOutBytes: number;
  audioDurMs: number;
  sttMs: number;
  llmMs: number;
  ttsMs: number;
  ttfaMs: number;
  totalMs: number;
  bottleneck: "stt" | "llm" | "tts";
};

const MAX = 10;
const ring: TurnTimingSample[] = [];

function bottleneckOf(m: { sttMs: number; llmMs: number; ttsMs: number }): TurnTimingSample["bottleneck"] {
  if (m.llmMs >= m.sttMs && m.llmMs >= m.ttsMs) return "llm";
  if (m.ttsMs >= m.sttMs && m.ttsMs >= m.llmMs) return "tts";
  return "stt";
}

export function recordTurn(sample: Omit<TurnTimingSample, "bottleneck" | "at"> & { at?: string }) {
  const full: TurnTimingSample = {
    ...sample,
    at: sample.at ?? new Date().toISOString(),
    bottleneck: bottleneckOf(sample),
  };
  ring.unshift(full);
  if (ring.length > MAX) ring.length = MAX;
}

export function listTurns(): TurnTimingSample[] {
  return [...ring];
}
