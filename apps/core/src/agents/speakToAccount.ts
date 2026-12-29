import { PROTOCOL_VERSION, type Persona } from "@yapbuddy/protocol";
import type { Db } from "../db/client.js";
import type { SessionHub } from "../gateway/sessions.js";
import { queueAgentSpeak } from "../services/agentSpeakQueue.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { SPOKEN_MAX_CHARS, capSpokenReply, deslopSpeech, stripAudioTags } from "../voice/deslop.js";
import { jobDoneChimeWav, pcm16MonoToWav, wavPcm16Payload } from "../voice/wav.js";
import { invokeOpenClawNode } from "./openclaw.js";

/**
 * Inbound agent notify path: TTS with buddy voice → play on all live sessions.
 * Used by Hermes notify and OpenClaw node `speak` (when Core synthesizes).
 * Caps length so Stick captions / playback stay short (Hermes/OpenClaw can dump essays).
 *
 * When `jobDone` and no live session + `db`/`buddyId` set: queue text for Stick welcome flush.
 */
export async function speakToAccount(opts: {
  billing?: import("../services/billing.js").BillingService;
  hub: SessionHub;
  voice: VoicePipeline;
  accountId: string;
  persona: Persona;
  text: string;
  caption?: string;
  /** Play chime + happy face before TTS (agent job-done / Kin-style notify). */
  jobDone?: boolean;
  /** Required with jobDone to queue when Stick/web are offline. */
  db?: Db;
  buddyId?: string;
}): Promise<{ ok: boolean; sessions: number; queued?: boolean; error?: string }> {
  const raw = opts.text.trim();
  if (!raw) return { ok: false, sessions: 0, error: "text_required" };
  // Keep [pause]/[laughs] for ElevenLabs v4 Turbo; strip only for display paths.
  const spoken = capSpokenReply(deslopSpeech(raw), { maxChars: SPOKEN_MAX_CHARS });
  const display = stripAudioTags(spoken);

  if (opts.billing?.meteringEnabled()) {
    const usage = await opts.billing.assertCanTalk(opts.accountId);
    if (!usage.allowed) return { ok: false, sessions: 0, error: usage.blockReason };
  }
  let live = opts.hub.sessionsForAccount(opts.accountId);
  if (!live.length) {
    if (opts.jobDone && opts.db && opts.buddyId) {
      await queueAgentSpeak(opts.db, opts.buddyId, spoken);
      console.log(
        JSON.stringify({
          msg: "agent_speak_queued",
          accountId: opts.accountId,
          buddyId: opts.buddyId,
          chars: spoken.length,
        }),
      );
      return { ok: true, sessions: 0, queued: true };
    }
    return { ok: false, sessions: 0, error: "no_live_session" };
  }

  const hold = await opts.billing?.reserveTurn(opts.accountId, live);
  if (hold && !hold.usage.allowed) return { ok: false, sessions: 0, error: hold.usage.blockReason };
  if (hold) live = live.filter(s => hold.deviceIds.includes(s.clientId));
  const delivery = { targets: live, delivered: new Set<string>() };
  try {
    const tts = await opts.voice.speakLine(opts.persona, spoken);
    if (!tts.length) return { ok: false, sessions: 0, error: "audio_required" };
    if (opts.jobDone) {
      for (const session of live) {
        opts.hub.send(session, { v: PROTOCOL_VERSION, type: "face.state", state: "happy" });
        opts.hub.send(session, {
          v: PROTOCOL_VERSION,
          type: "caption.line",
          text: "✓",
          index: 0,
          total: 1,
        });
      }
    }

    // Chime rides in the same clip: Stick won't start a sub-0.25 s PCM stream before the
    // next audio.stream wipes its queue, so a separate chime would never be heard.
    const audio = opts.jobDone ? prependJobDoneChime(tts) : tts;
    const result = await invokeOpenClawNode(
      opts.hub,
      opts.accountId,
      { command: "speak", text: display, accountId: opts.accountId },
      audio, delivery,
    );
    if (opts.caption?.trim()) {
      await invokeOpenClawNode(opts.hub, opts.accountId, {
        command: "caption",
        text: capSpokenReply(opts.caption.trim(), { maxChars: 120 }),
        accountId: opts.accountId,
      }, undefined, delivery);
    }
    return result;
  } finally {
    try {
      if (delivery.delivered.size) await hold?.finish([...delivery.delivered]);
    } finally {
      await hold?.release();
    }
  }
}

function prependJobDoneChime(tts: Buffer): Buffer {
  const { pcm, sampleRate } = wavPcm16Payload(tts);
  const chime = wavPcm16Payload(jobDoneChimeWav(sampleRate)).pcm;
  return pcm16MonoToWav(Buffer.concat([chime, pcm]), sampleRate);
}
