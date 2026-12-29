import type { Env } from "@yapbuddy/config";
import type { LiveSession, SessionHub } from "../gateway/sessions.js";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { playWavOnSession } from "../services/stickAudio.js";

/** Capability descriptor OpenClaw (or ops) can use to treat Core as a voice node. */
export function openClawNodeDescriptor(env: Env) {
  return {
    kind: "yapbuddy.stick",
    name: "YapBuddy",
    gateway: env.APP_URL,
    commands: [
      {
        name: "speak",
        description: "TTS + play on live Stick/web sessions for an account",
        params: { accountId: "string?", email: "string?", text: "string" },
      },
      {
        name: "caption",
        description: "Show a caption line on live sessions",
        params: { accountId: "string?", email: "string?", text: "string" },
      },
      {
        name: "face",
        description: "Set face.state on live sessions",
        params: {
          accountId: "string?",
          email: "string?",
          state: "idle|listening|thinking|talking|sleeping|error|tool|offline|happy|sad",
        },
      },
    ],
    notes:
      "PTT audio still enters via YapBuddy WS. Pair Stick normally; Core relays speak/caption/face. " +
      "Account picks one backend (buddy|hermes|openclaw|pipedream|webhook) × direction (one_way|two_way). " +
      "With openclaw two_way, Core POSTs PTT turns to {gateway}/v1/runs (Hermes-compatible) and accepts invoke; " +
      "invoke is rejected (403) unless the account selected openclaw two_way — see docs/AGENT_STACK.md. " +
      "User profile (name/city/likes from onboarding) via GET /api/agents/profile.",
    profileApi: "/api/agents/profile",
  };
}

export type OpenClawInvoke = {
  command: "speak" | "caption" | "face";
  accountId?: string;
  email?: string;
  text?: string;
  state?:
    | "idle"
    | "listening"
    | "thinking"
    | "talking"
    | "sleeping"
    | "error"
    | "tool"
    | "offline"
    | "happy"
    | "sad";
};

/**
 * Invoke a node command against live WS sessions for an account.
 * speak requires a pre-synthesized audio Buffer from the caller (Core TTS).
 */
export async function invokeOpenClawNode(
  hub: SessionHub,
  accountId: string,
  cmd: OpenClawInvoke,
  audio?: Buffer,
  delivery?: { targets: LiveSession[]; delivered: Set<string> },
): Promise<{ ok: boolean; sessions: number; error?: string }> {
  const candidates = hub.sessionsForAccount(accountId).filter(s => !delivery || delivery.targets.includes(s));
  const valid = await Promise.all(candidates.map(s => s.ensureCurrent?.() ?? true));
  const sessions = candidates.filter((_, index) => valid[index]);
  if (!sessions.length) {
    return { ok: false, sessions: 0, error: "no_live_session" };
  }

  if (cmd.command === "speak") {
    if (!cmd.text?.trim()) return { ok: false, sessions: 0, error: "text_required" };
    if (!audio?.length) return { ok: false, sessions: 0, error: "audio_required" };
    for (const live of sessions) {
      hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "talking" });
      const playing = playWavOnSession(hub, live, audio);
      const { streamCaptions } = await import("../gateway/captions.js");
      const { wavDurationMs } = await import("../voice/wav.js");
      await streamCaptions(cmd.text, (m) => hub.send(live, m), {
        durationMs: wavDurationMs(audio),
      });
      await playing;
      if (delivery && live.ws.readyState === live.ws.OPEN) delivery.delivered.add(live.clientId);
      hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state: "idle" });
    }
    return { ok: true, sessions: sessions.length };
  }

  if (cmd.command === "caption") {
    if (!cmd.text?.trim()) return { ok: false, sessions: 0, error: "text_required" };
    for (const live of sessions) {
      hub.send(live, {
        v: PROTOCOL_VERSION,
        type: "caption.line",
        text: cmd.text.slice(0, 120),
        index: 0,
        total: 1,
      });
    }
    return { ok: true, sessions: sessions.length };
  }

  if (cmd.command === "face") {
    const state = cmd.state ?? "idle";
    for (const live of sessions) {
      hub.send(live, { v: PROTOCOL_VERSION, type: "face.state", state });
    }
    return { ok: true, sessions: sessions.length };
  }

  return { ok: false, sessions: 0, error: "unknown_command" };
}
