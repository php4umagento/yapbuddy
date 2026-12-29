import { EventEmitter } from "node:events";
import WebSocket from "ws";
import {
  PLUGIN_PROTOCOL_V,
  toPluginWsUrl,
  type PluginSpeak,
  type PluginTurn,
} from "./protocol.js";

export type YapBuddyCreds = {
  coreUrl: string;
  pluginWsUrl?: string;
  accountId: string;
  pairToken: string;
};

/**
 * Outbound WebSocket client to YapBuddy Core `/ws/agents/plugin`.
 */
export class YapBuddyCoreClient extends EventEmitter {
  private ws: WebSocket | null = null;
  private stopped = false;
  private backoffMs = 1000;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private creds: YapBuddyCreds) {
    super();
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.clearPing();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  speak(text: string, turnId?: string) {
    const frame: PluginSpeak = { v: PLUGIN_PROTOCOL_V, type: "speak", text };
    if (turnId) frame.turnId = turnId;
    this.send(frame);
  }

  caption(text: string) {
    this.send({ v: PLUGIN_PROTOCOL_V, type: "caption", text });
  }

  /** Progressive status while a turn is running (Core → Stick/web caption). */
  status(text: string, turnId?: string) {
    this.send({ v: PLUGIN_PROTOCOL_V, type: "status", text, ...(turnId ? { turnId } : {}) });
  }

  face(
    state:
      | "idle"
      | "listening"
      | "thinking"
      | "talking"
      | "sleeping"
      | "error"
      | "tool"
      | "offline",
  ) {
    this.send({ v: PLUGIN_PROTOCOL_V, type: "face", state });
  }

  private connect() {
    if (this.stopped) return;
    const url = toPluginWsUrl(this.creds.coreUrl, this.creds.pluginWsUrl);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          v: PLUGIN_PROTOCOL_V,
          type: "hello",
          backend: "openclaw",
          accountId: this.creds.accountId,
          token: this.creds.pairToken,
        }),
      );
    });

    ws.on("message", (data) => {
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(typeof data === "string" ? data : data.toString("utf8"));
      } catch {
        return;
      }
      if (frame.v !== PLUGIN_PROTOCOL_V || typeof frame.type !== "string") return;
      if (frame.type === "hello_ok") {
        this.backoffMs = 1000;
        this.emit("online");
        this.startPing();
        return;
      }
      if (frame.type === "ping") {
        this.send({ v: PLUGIN_PROTOCOL_V, type: "pong" });
        return;
      }
      if (frame.type === "pong") return;
      if (frame.type === "turn") {
        this.face("thinking");
        this.emit("turn", frame as PluginTurn);
        return;
      }
      if (frame.type === "cancel") {
        this.emit("cancel", frame);
        return;
      }
      if (frame.type === "error") {
        this.emit("error", new Error(String(frame.message ?? frame.code ?? "plugin_error")));
      }
    });

    ws.on("close", () => {
      this.clearPing();
      this.ws = null;
      this.emit("offline");
      if (!this.stopped) {
        const wait = this.backoffMs;
        this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
        setTimeout(() => this.connect(), wait);
      }
    });

    ws.on("error", () => {
      /* close handler reconnects */
    });
  }

  private send(frame: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(frame));
    }
  }

  private startPing() {
    this.clearPing();
    this.pingTimer = setInterval(() => {
      this.send({ v: PLUGIN_PROTOCOL_V, type: "ping" });
    }, 25_000);
  }

  private clearPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
