import type { AudioUplinkFormat, ServerMessage } from "@yapbuddy/protocol";
import type { WebSocket } from "ws";
import { applyStickCavityEq, boostStickReplyWav } from "../voice/wav.js";
import type { OpusUplinkDecoder } from "../voice/opus.js";

/** ESP32 arduinoWebSockets hard limit — keep frames under 15 KiB. */
const STICK_WS_FRAME = 4096;
/** PCM16 @ 16 kHz mono — used to pace Stick downlink to ~realtime + lead. */
const STICK_PCM_BYTES_PER_MS = 32;
/**
 * Initial pipe fill, then exact-realtime emit. Proxies (Cloudflare) accept into
 * their own buffers — wall-clock "ahead" pacing alone still blasts after TTS
 * stalls (songs): Node catches up seconds of PCM in milliseconds, CF dumps to
 * Stick → overflow drops + underrun gaps. After the lead fill we never inject
 * faster than realtime, even when local TTS backlog is large.
 *
 * Lead must cover CF/WSS jitter: ~500ms still underran mid-reply on staging;
 * Stick ring is ~12s so ~1.8s fill is safe.
 */
const STICK_PCM_LEAD_MS = 1800;
/** Wait when Node's outbound WS buffer exceeds this (~1.5 s of PCM). */
const STICK_WS_HIGH_WATER = 48 * 1024;
/**
 * Stick heartbeats every 30s awake / 120s panel-asleep. No inbound past this ⇒
 * treat as gone (hard power-off leaves a half-open WS through CF otherwise).
 */
export const STICK_STALE_MS = 180_000;
/** How often to terminate stale Stick sockets. */
export const STICK_STALE_SWEEP_MS = 15_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export type StickPcmStreamStats = {
  bytes: number;
  frames: number;
  waitMs: number;
  maxBuffered: number;
  startedAt: number;
  /** Wall time of last frame send — steady-state pacing anchor. */
  lastSendAt?: number;
};

export interface LiveSession {
  ws: WebSocket;
  accountId: string;
  clientId: string;
  buddyId: string;
  privacyEpoch?: number;
  ensureCurrent?: () => Promise<boolean>;
  independentProfileId?: string;
  privateTimeZone?: string;
  privateUpdate?: { version: string; target: string | null; until: number };
  disclosureSent?: boolean;
  privateHoldAt?: number;
  privateAnnouncement?: Promise<void>;
  kind: string;
  audioChunks: Buffer[];
  /** Negotiated PTT uplink codec (default pcm_s16le for older clients). */
  audioUplink?: AudioUplinkFormat;
  /** Stateful Opus decoder for the current PTT hold. */
  opusDecoder?: OpusUplinkDecoder;
  /** Streaming STT for the PTT hold in progress. */
  liveStt?: import("../voice/types.js").LiveStt;
  /** Peak |sample| from last ptt.end (Stick debug / turn ring). */
  lastAudioPeak?: number;
  lastAudioInBytes?: number;
  /** Last heartbeat reading. */
  batteryPct?: number;
  /** No unprompted speech before this time (PTT hold or reply playing). */
  busyUntil?: number;
  /** True for the whole spoken turn (STT/LLM/TTS), not just a timer window. */
  turnInProgress?: boolean;
  /**
   * Stick: Core already sent `audio.stream` for this turn. On failure we must send
   * `audio.stream.end` or firmware keeps treating binary as PCM (garbled next reply).
   */
  pcmStreamOpen?: boolean;
  /** Last heartbeat: USB powered / charging — skip low-battery alerts. */
  charging?: boolean;
  /** Stick speaker loudness 0–100 (from clients.speaker_volume). */
  speakerVolume?: number;
  /** Live Stick PCM stream counters (reset when audio.stream opens). */
  pcmStats?: StickPcmStreamStats;
  /** Idle follow-up nudge timer (cleared on PTT / disconnect). */
  followUpTimer?: ReturnType<typeof setTimeout> | null;
  /** Last inbound WS activity (hello / heartbeat / PTT / …). Stick presence. */
  lastSeenAt?: number;
}

export class SessionHub {
  private byClient = new Map<string, Set<LiveSession>>();
  private byAccount = new Map<string, Set<LiveSession>>();
  private byWs = new Map<WebSocket, LiveSession>();

  /** One session per socket: a repeated hello replaces the earlier one. */
  add(session: LiveSession) {
    const prev = this.byWs.get(session.ws);
    if (prev) this.remove(prev);
    session.lastSeenAt = Date.now();
    this.byWs.set(session.ws, session);
    const c = this.byClient.get(session.clientId) ?? new Set();
    c.add(session);
    this.byClient.set(session.clientId, c);
    const a = this.byAccount.get(session.accountId) ?? new Set();
    a.add(session);
    this.byAccount.set(session.accountId, a);
  }

  touch(session: LiveSession) {
    session.lastSeenAt = Date.now();
  }

  /** Live sessions (for stale Stick sweep). */
  allSessions(): LiveSession[] {
    return [...this.byWs.values()];
  }

  /**
   * Hard-kill Stick sockets with no inbound traffic for STICK_STALE_MS.
   * Triggers the normal `close` → hub.remove path so Devices shows Offline.
   */
  sweepStaleSticks(now = Date.now()): number {
    let n = 0;
    for (const live of this.byWs.values()) {
      if (live.kind !== "stick") continue;
      const last = live.lastSeenAt ?? 0;
      if (now - last < STICK_STALE_MS) continue;
      console.log(
        JSON.stringify({
          msg: "stick_ws_stale_terminate",
          clientId: live.clientId,
          quietMs: now - last,
        }),
      );
      try {
        live.ws.terminate();
      } catch {
        /* ignore */
      }
      n++;
    }
    return n;
  }

  remove(session: LiveSession) {
    if (this.byWs.get(session.ws) === session) this.byWs.delete(session.ws);
    this.byClient.get(session.clientId)?.delete(session);
    this.byAccount.get(session.accountId)?.delete(session);
  }

  send(session: LiveSession, msg: ServerMessage) {
    if (session.ws.readyState === session.ws.OPEN) {
      session.ws.send(JSON.stringify(msg));
    }
  }

  sendBinary(session: LiveSession, data: Buffer) {
    if (session.ws.readyState !== session.ws.OPEN) return;
    // Stick only: Links2004/arduinoWebSockets disconnects (1009) on any single
    // incoming frame > WEBSOCKETS_MAX_DATA_SIZE (15 KiB on ESP32). PCM16@16kHz
    // TTS is ~32 KB/s, so almost every reply exceeds that. Chunk to 4 KiB —
    // firmware onBin() already reassembles. Web clients expect one full WAV
    // per message (TalkClient.playReplyAudio), so leave those unchunked.
    // Stick: cavity EQ (HPF + presence) + per-device volume — less boom into mic.
    if (session.kind === "stick") {
      const boosted = boostStickReplyWav(data, session.speakerVolume ?? 100);
      for (let off = 0; off < boosted.length; off += STICK_WS_FRAME) {
        if (session.ws.readyState !== session.ws.OPEN) return;
        session.ws.send(boosted.subarray(off, off + STICK_WS_FRAME));
      }
      return;
    }
    session.ws.send(data);
  }

  /**
   * Stick early-play path: raw PCM16 LE mono after `audio.stream`.
   * Same cavity EQ as WAV replies; does not wrap as WAV.
   * Fills ~1.8s ASAP, then emits at realtime (never faster) so Cloudflare
   * cannot accumulate a catch-up dump that overflows the Stick ring.
   */
  async sendBinaryPcm(session: LiveSession, pcm: Buffer): Promise<void> {
    if (session.ws.readyState !== session.ws.OPEN) return;
    if (session.kind !== "stick") {
      this.sendBinary(session, pcm);
      return;
    }
    if (!session.pcmStats) {
      session.pcmStats = {
        bytes: 0,
        frames: 0,
        waitMs: 0,
        maxBuffered: 0,
        startedAt: Date.now(),
      };
    }
    const stats = session.pcmStats;
    const boosted = applyStickCavityEq(pcm, session.speakerVolume ?? 100);
    for (let off = 0; off < boosted.length; off += STICK_WS_FRAME) {
      if (session.ws.readyState !== session.ws.OPEN) return;
      const chunk = boosted.subarray(off, off + STICK_WS_FRAME);

      // Socket backpressure (direct path / slow consumer).
      const tWait = Date.now();
      while (
        session.ws.readyState === session.ws.OPEN &&
        (session.ws.bufferedAmount ?? 0) > STICK_WS_HIGH_WATER
      ) {
        await sleep(10);
      }
      stats.waitMs += Date.now() - tWait;
      stats.maxBuffered = Math.max(stats.maxBuffered, session.ws.bufferedAmount ?? 0);
      if (session.ws.readyState !== session.ws.OPEN) return;

      const audioMsBefore = stats.bytes / STICK_PCM_BYTES_PER_MS;
      const chunkMs = chunk.length / STICK_PCM_BYTES_PER_MS;
      if (audioMsBefore >= STICK_PCM_LEAD_MS) {
        // Steady state: at most realtime since last frame (no catch-up blast).
        const anchor = stats.lastSendAt ?? stats.startedAt;
        const wait = Math.ceil(anchor + chunkMs - Date.now());
        if (wait > 0) {
          await sleep(wait);
          stats.waitMs += wait;
        }
      } else {
        // Lead fill only — still cap so a single huge TTS backlog cannot dump
        // more than LEAD ms of audio into the proxy in one event-loop spin.
        const audioMsAfter = audioMsBefore + chunkMs;
        const elapsed = Date.now() - stats.startedAt;
        const ahead = audioMsAfter - elapsed;
        if (ahead > STICK_PCM_LEAD_MS) {
          const pause = Math.ceil(ahead - STICK_PCM_LEAD_MS);
          await sleep(pause);
          stats.waitMs += pause;
        }
      }

      if (session.ws.readyState !== session.ws.OPEN) return;
      session.ws.send(chunk);
      stats.bytes += chunk.length;
      stats.frames += 1;
      stats.lastSendAt = Date.now();
      stats.maxBuffered = Math.max(stats.maxBuffered, session.ws.bufferedAmount ?? 0);
    }
  }

  fanoutAccount(accountId: string, msg: ServerMessage, except?: LiveSession) {
    const set = this.byAccount.get(accountId);
    if (!set) return;
    for (const s of set) {
      if (s.independentProfileId) continue;
      // Keep memory/persona aligned after HTTP or voice character switches.
      if (msg.type === "persona.updated" && msg.persona?.buddyId) {
        s.buddyId = msg.persona.buddyId;
      }
      if (s === except) continue;
      this.send(s, msg);
    }
  }

  onlineClients(accountId: string): string[] {
    const now = Date.now();
    return [...(this.byAccount.get(accountId) ?? [])]
      .filter((s) => s.kind !== "stick" || now - (s.lastSeenAt ?? 0) < STICK_STALE_MS)
      .map((s) => s.clientId);
  }

  sessionsForAccount(accountId: string): LiveSession[] {
    return this.connectionsForAccount(accountId).filter(s => !s.independentProfileId);
  }

  /** Includes independent devices. Only for administrative disconnects. */
  connectionsForAccount(accountId: string): LiveSession[] {
    return [...(this.byAccount.get(accountId) ?? [])];
  }
}
