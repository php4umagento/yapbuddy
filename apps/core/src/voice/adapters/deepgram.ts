import WebSocket from "ws";
import { voiceSignal } from "../httpTimeout.js";
import type { LiveStt, SttAdapter } from "../types.js";

const FINISH_TIMEOUT_MS = 1500;
/** 10 s of PCM16 @ 16 kHz, twice the Stick's record cap; bounds paid audio per hold. */
const MAX_LIVE_BYTES = 320_000;

export function openDeepgramLive(
  apiKey: string,
  language: string,
  base = "wss://api.deepgram.com",
): LiveStt {
  const ws = new WebSocket(
    `${base}/v1/listen?model=nova-3&language=${language}&punctuate=true&encoding=linear16&sample_rate=16000&channels=1`,
    { headers: { Authorization: `Token ${apiKey}` } },
  );
  const queue: Array<Buffer | string> = [];
  const finals: string[] = [];
  let settle: ((err?: Error) => void) | undefined;
  let failed: Error | undefined;
  const fail = (err: Error) => {
    failed ??= err;
    settle?.(err);
  };
  const send = (data: Buffer | string) => {
    if (ws.readyState === WebSocket.CONNECTING) queue.push(data);
    else if (ws.readyState === WebSocket.OPEN) ws.send(data);
  };
  ws.on("open", () => queue.splice(0).forEach((d) => ws.send(d)));
  ws.on("error", fail);
  // A close before the finalize reply means part of the speech may be missing.
  ws.on("close", () => fail(new Error("deepgram_live_closed")));
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as {
        is_final?: boolean;
        from_finalize?: boolean;
        channel?: { alternatives?: Array<{ transcript?: string }> };
      };
      const text = msg.channel?.alternatives?.[0]?.transcript?.trim();
      if (msg.is_final && text) finals.push(text);
      if (msg.from_finalize) settle?.();
    } catch (err) {
      fail(err as Error);
    }
  });
  let bytes = 0;
  return {
    write(pcm) {
      bytes += pcm.length;
      if (bytes <= MAX_LIVE_BYTES) send(pcm);
    },
    finish() {
      return new Promise((resolve, reject) => {
        if (failed) return reject(failed);
        const timer = setTimeout(() => settle?.(new Error("deepgram_live_timeout")), FINISH_TIMEOUT_MS);
        settle = (err) => {
          settle = undefined;
          clearTimeout(timer);
          ws.close();
          if (err) reject(err);
          else resolve(finals.join(" "));
        };
        send(JSON.stringify({ type: "Finalize" }));
      });
    },
    close: () => ws.close(),
  };
}

export function createDeepgramStt(apiKey: string): SttAdapter {
  return {
    id: "deepgram",
    live: (opts) => openDeepgramLive(apiKey, opts.language),
    async transcribe(audio, opts) {
      const url = new URL("https://api.deepgram.com/v1/listen");
      url.searchParams.set("model", "nova-3");
      url.searchParams.set("language", opts.language);
      // smart_format adds post-processing latency; we deslop/caption ourselves.
      url.searchParams.set("smart_format", "false");
      url.searchParams.set("punctuate", "true");
      // Browser MediaRecorder → webm/opus; Stick may send wav/pcm. Deepgram sniffs containers.
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": "application/octet-stream",
        },
        body: audio,
        signal: voiceSignal("stt"),
      });
      if (!res.ok) {
        throw new Error(`Deepgram STT failed: ${res.status} ${await res.text()}`);
      }
      const json = (await res.json()) as {
        results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
      };
      return json.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
    },
  };
}
