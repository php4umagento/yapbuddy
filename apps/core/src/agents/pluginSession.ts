import { abuse } from "../util/abuse.js";
import { randomBytes } from "node:crypto";
import type { WebSocket } from "ws";
import type { Persona } from "@yapbuddy/protocol";
import type { AgentUserProfile } from "./types.js";
import {
  PLUGIN_PROTOCOL_V,
  parsePluginFrame,
  type PluginBackend,
  type PluginFaceState,
  type PluginServerFrame,
  type PluginTurn,
} from "./pluginProtocol.js";

export type PluginProactiveHandlers = {
  speak: (accountId: string, text: string) => Promise<void>;
  caption: (accountId: string, text: string) => Promise<void>;
  face: (accountId: string, state: PluginFaceState) => Promise<void>;
};

type PendingTurn = {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

type PluginAuthorization = () => Promise<"active" | "inactive" | "revoked">;

type LivePlugin = {
  authorize?: PluginAuthorization;
  ip?: string;
  ws: WebSocket;
  accountId: string;
  backend: PluginBackend;
  pending: Map<string, PendingTurn>;
};

const FACE_STATES: ReadonlySet<string> = new Set([
  "idle",
  "listening",
  "thinking",
  "talking",
  "sleeping",
  "error",
  "tool",
  "offline",
]);

const sessionKey = (accountId: string, backend: PluginBackend) => `${accountId}:${backend}`;

/**
 * Outbound plugin sessions: Hermes/OpenClaw dial Core (Telegram-style).
 * PTT two-way waits on a matching `speak` frame for the turnId.
 */
export class PluginSessionHub {
  private live = new Map<string, LivePlugin>();
  private handlers: PluginProactiveHandlers | null = null;
  private turnTimeoutMs: number;

  constructor(opts: { turnTimeoutMs?: number } = {}) {
    this.turnTimeoutMs = opts.turnTimeoutMs ?? 45_000;
  }

  setHandlers(handlers: PluginProactiveHandlers) {
    this.handlers = handlers;
  }

  isOnline(accountId: string, backend: PluginBackend): boolean {
    const s = this.live.get(sessionKey(accountId, backend));
    return Boolean(s && s.ws.readyState === 1);
  }

  onlineBackends(accountId: string): PluginBackend[] {
    const out: PluginBackend[] = [];
    for (const b of ["hermes", "openclaw"] as const) {
      if (this.isOnline(accountId, b)) out.push(b);
    }
    return out;
  }

  /** Replace any prior connection for this account+backend. */
  attach(ws: WebSocket, accountId: string, backend: PluginBackend, authorize?: PluginAuthorization, ip?: string) {
    const key = sessionKey(accountId, backend);
    const prev = this.live.get(key);
    if (prev) {
      for (const p of prev.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("plugin_replaced"));
      }
      try {
        prev.ws.close();
      } catch {
        /* ignore */
      }
    }
    const session: LivePlugin = { ws, accountId, backend, pending: new Map(), authorize, ip };
    this.live.set(key, session);

    const timer = authorize ? setInterval(() => void this.canAct(session), 15_000) : undefined;
    timer?.unref();
    let checking = 0;
    ws.on("message", (data) => {
      if (ip && abuse.retryAfter(ip)) return ws.terminate();
      if (checking >= 16) {
        ws.close(1008, "too many pending messages");
        return;
      }
      checking++;
      void this.onMessage(session, typeof data === "string" ? data : data.toString("utf8"))
        .catch(() => ws.close(1011))
        .finally(() => { checking--; });
    });
    ws.on("close", () => {
      clearInterval(timer);
      if (this.live.get(key) === session) {
        for (const p of session.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error("plugin_disconnected"));
        }
        this.live.delete(key);
        // Stick/web show offline briefly when the plugin drops mid-session.
        if (!authorize) void this.handlers?.face(accountId, "offline");
      }
    });
    ws.on("error", () => {
      /* close handler cleans up */
    });

    this.send(ws, {
      v: PLUGIN_PROTOCOL_V,
      type: "hello_ok",
      accountId,
      backend,
    });
    // Clear offline face / welcome-back presence after a reconnect.
    void this.canAct(session).then(active => {
      if (active) return this.handlers?.face(accountId, "idle");
    }).catch(() => ws.close(1011));
    console.log(JSON.stringify({ msg: "plugin_session_online", accountId, backend }));
  }

  disconnectAccount(accountId: string) {
    for (const backend of ["hermes", "openclaw"] as const) {
      this.live.get(sessionKey(accountId, backend))?.ws.close(1008, "credentials revoked");
    }
  }

  /**
   * Abort pending plugin turns for an account (all backends, or one).
   * Sends `cancel` to the plugin; resolves pending waiters as failed.
   * Callers that only want to stop TTS should mute locally — this is brain cancel.
   */
  cancelPending(accountId: string, backend?: PluginBackend) {
    const backends = backend ? [backend] : (["hermes", "openclaw"] as const);
    for (const b of backends) {
      const session = this.live.get(sessionKey(accountId, b));
      if (!session) continue;
      const ids = [...session.pending.keys()];
      for (const turnId of ids) {
        const pending = session.pending.get(turnId);
        if (!pending) continue;
        clearTimeout(pending.timer);
        session.pending.delete(turnId);
        pending.reject(new Error("cancelled"));
        try {
          this.send(session.ws, { v: PLUGIN_PROTOCOL_V, type: "cancel", turnId });
        } catch {
          /* ignore */
        }
      }
      if (!ids.length) {
        // No tracked turn — still nudge plugin to stop current work if any.
        try {
          this.send(session.ws, { v: PLUGIN_PROTOCOL_V, type: "cancel" });
        } catch {
          /* ignore */
        }
      }
    }
  }

  /**
   * Send a PTT turn to the plugin and wait for `speak` with the same turnId.
   */
  async requestTurn(opts: {
    accountId: string;
    backend: PluginBackend;
    transcript: string;
    persona: Persona;
    profile?: AgentUserProfile;
  }): Promise<{ ok: true; text: string } | { ok: false; error: "offline" | "timeout" | "failed" }> {
    const session = this.live.get(sessionKey(opts.accountId, opts.backend));
    if (!session || !await this.canAct(session)) return { ok: false, error: "offline" };

    const turnId = `turn_${randomBytes(8).toString("hex")}`;
    const frame: PluginTurn = {
      v: PLUGIN_PROTOCOL_V,
      type: "turn",
      turnId,
      transcript: opts.transcript,
      language: opts.persona.speakingLanguage,
      persona: {
        displayName: opts.persona.displayName,
        speakingLanguage: opts.persona.speakingLanguage,
      },
      profile: opts.profile
        ? {
            name: opts.profile.name,
            homeCity: opts.profile.homeCity,
            likes: opts.profile.likes,
            dislikes: opts.profile.dislikes,
            onboardingStatus: opts.profile.onboardingStatus,
          }
        : null,
    };

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        session.pending.delete(turnId);
        resolve({ ok: false, error: "timeout" });
      }, this.turnTimeoutMs);
      session.pending.set(turnId, {
        timer,
        resolve: (text) => resolve({ ok: true, text }),
        reject: () => resolve({ ok: false, error: "failed" }),
      });
      try {
        this.send(session.ws, frame);
      } catch {
        clearTimeout(timer);
        session.pending.delete(turnId);
        resolve({ ok: false, error: "failed" });
      }
    });
  }

  private async canAct(session: LivePlugin): Promise<boolean> {
    const current = () => session.ws.readyState === 1 &&
      this.live.get(sessionKey(session.accountId, session.backend)) === session;
    if (!current()) return false;
    try {
      const state = await session.authorize?.();
      if (state === "revoked") session.ws.close(1008, "credentials revoked");
      return current() && state !== "revoked" && state !== "inactive";
    } catch {
      session.ws.close(1011);
      return false;
    }
  }

  private async onMessage(session: LivePlugin, raw: string) {
    const data = parsePluginFrame(raw);
    if (!data || data.v !== PLUGIN_PROTOCOL_V || typeof data.type !== "string") {
      if (session.ip) abuse.record(session.ip, "malformed", "plugin");
      return;
    }

    if (data.type === "ping") {
      this.send(session.ws, { v: PLUGIN_PROTOCOL_V, type: "pong" });
      return;
    }

    if (!await this.canAct(session)) return;

    if (data.type === "speak") {
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!text) return;
      const turnId = typeof data.turnId === "string" ? data.turnId : "";
      if (turnId) {
        const pending = session.pending.get(turnId);
        if (pending) {
          clearTimeout(pending.timer);
          session.pending.delete(turnId);
          pending.resolve(text);
          return;
        }
      }
      // Job-done / proactive: face talking is set inside speakToAccount path via invoke.
      await this.handlers?.speak(session.accountId, text);
      return;
    }

    if (data.type === "caption" || data.type === "status") {
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (text) await this.handlers?.caption(session.accountId, text);
      return;
    }

    if (data.type === "face") {
      const state = data.state;
      if (typeof state === "string" && FACE_STATES.has(state)) {
        await this.handlers?.face(session.accountId, state as PluginFaceState);
      }
    }
  }

  private send(ws: WebSocket, frame: PluginServerFrame) {
    if (ws.readyState === 1) ws.send(JSON.stringify(frame));
  }
}

export function newAgentPairToken(): string {
  return `ybp_${randomBytes(24).toString("base64url")}`;
}
