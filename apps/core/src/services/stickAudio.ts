import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import type { SessionHub, LiveSession } from "../gateway/sessions.js";
import { wavDurationMs, wavPcm16Payload } from "../voice/wav.js";

type StickAudioHub = Pick<SessionHub, "send" | "sendBinary" | "sendBinaryPcm">;

/**
 * Play a synthesized WAV on any live session.
 *
 * Stick: `audio.stream` → paced PCM → `audio.stream.end` (same as PTT replies). A bare
 * WAV dump through CF/WSS after PCM turns showed captions with a silent speaker.
 * Web: one unchunked WAV (TalkClient plays each message as a full file).
 */
export async function playWavOnSession(
  hub: StickAudioHub,
  live: LiveSession,
  wav: Buffer,
): Promise<{ durationMs: number }> {
  const durationMs = wavDurationMs(wav);
  if (live.kind !== "stick") {
    hub.sendBinary(live, wav);
    return { durationMs };
  }
  // Close a half-open stream so the next binary isn't treated as PCM forever.
  if (live.pcmStreamOpen) {
    hub.send(live, { v: PROTOCOL_VERSION, type: "audio.stream.end", durationMs: 0 });
  }
  const { pcm, sampleRate } = wavPcm16Payload(wav);
  hub.send(live, {
    v: PROTOCOL_VERSION,
    type: "audio.stream",
    sampleRate,
    format: "pcm_s16le",
    durationMs,
  });
  live.pcmStreamOpen = true;
  live.pcmStats = undefined;
  try {
    await hub.sendBinaryPcm(live, pcm);
  } finally {
    hub.send(live, { v: PROTOCOL_VERSION, type: "audio.stream.end", durationMs });
    live.pcmStreamOpen = false;
    live.pcmStats = undefined;
  }
  return { durationMs };
}
