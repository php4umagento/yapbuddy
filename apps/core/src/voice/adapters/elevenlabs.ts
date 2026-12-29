import type { TtsAdapter } from "../types.js";
import { voiceExtraGainDb } from "../../services/characters.js";
import { voiceSignal } from "../httpTimeout.js";
import { expandUnitsForSpeech } from "../speakUnits.js";
import { applyPcm16GainDb, pcm16MonoToWav } from "../wav.js";

/**
 * v4 Turbo: audio tags ([pause], [laughs], …) + ~Flash-class first-byte latency.
 * Do not pass optimize_streaming_latency — API 400s on eleven_v4_turbo.
 */
const ELEVEN_MODEL = "eleven_v4_turbo";
/** Yield about 128 ms of PCM per chunk (~4 KiB) so Stick can start early. */
const STREAM_CHUNK_BYTES = 4096;

function gainChunk(pcm: Buffer, voiceId: string): Buffer {
  const db = voiceExtraGainDb(voiceId);
  return db ? applyPcm16GainDb(pcm, db) : pcm;
}

async function* streamElevenPcm(
  apiKey: string,
  text: string,
  voiceId: string,
  language: string,
): AsyncGenerator<Buffer> {
  // Keep [pause]/[laughs]/… for v4 Turbo; captions strip separately.
  const spoken = expandUnitsForSpeech(text, language);
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream?output_format=pcm_16000`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/pcm",
      },
      body: JSON.stringify({
        text: spoken,
        model_id: ELEVEN_MODEL,
        voice_settings: {
          stability: 0.45,
          similarity_boost: 0.75,
          style: 0.2,
          use_speaker_boost: true,
        },
      }),
      signal: voiceSignal("tts"),
    },
  );
  if (!res.ok) throw new Error(`ElevenLabs TTS failed: ${res.status} ${await res.text()}`);
  if (!res.body) {
    const pcm = Buffer.from(await res.arrayBuffer());
    if (pcm.length) yield gainChunk(pcm, voiceId);
    return;
  }
  const reader = res.body.getReader();
  let pending = Buffer.alloc(0);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    pending = Buffer.concat([pending, Buffer.from(value)]);
    while (pending.length >= STREAM_CHUNK_BYTES) {
      const n = STREAM_CHUNK_BYTES - (STREAM_CHUNK_BYTES % 2);
      yield gainChunk(pending.subarray(0, n), voiceId);
      pending = pending.subarray(n);
    }
  }
  if (pending.length >= 2) {
    yield gainChunk(pending.subarray(0, pending.length - (pending.length % 2)), voiceId);
  }
}

export function createElevenLabsTts(apiKey: string): TtsAdapter {
  return {
    id: "elevenlabs",
    async synthesize(text, opts) {
      const voiceId = opts.voiceId || "wo6udizrrtpIxWGp2qJk";
      const chunks: Buffer[] = [];
      for await (const c of streamElevenPcm(apiKey, text, voiceId, opts.language)) chunks.push(c);
      return pcm16MonoToWav(Buffer.concat(chunks), 16_000);
    },
    synthesizeStream(text, opts) {
      const voiceId = opts.voiceId || "wo6udizrrtpIxWGp2qJk";
      return streamElevenPcm(apiKey, text, voiceId, opts.language);
    },
  };
}
