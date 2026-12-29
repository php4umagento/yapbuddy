/** Shared YapBuddy ↔ Hermes/OpenClaw plugin WebSocket frames (v1). */

export const PLUGIN_PROTOCOL_V = 1 as const;

export type PluginBackend = "hermes" | "openclaw";

export type PluginHello = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "hello";
  backend: PluginBackend;
  accountId: string;
  token: string;
};

export type PluginHelloOk = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "hello_ok";
  accountId: string;
  backend: PluginBackend;
};

export type PluginTurn = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "turn";
  turnId: string;
  transcript: string;
  language: string;
  persona: { displayName: string; speakingLanguage: string };
  profile: {
    name: string;
    homeCity: string;
    likes: string;
    dislikes: string;
    onboardingStatus: string;
  } | null;
};

export type PluginSpeak = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "speak";
  /** When set, completes a pending PTT turn; omit for proactive speak. */
  turnId?: string;
  text: string;
};

export type PluginCaption = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "caption";
  text: string;
};

export type PluginFaceState =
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

export type PluginFace = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "face";
  state: PluginFaceState;
};

/** Progressive status while a turn is pending (Core → caption.line on Stick/web). */
export type PluginStatus = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "status";
  text: string;
  turnId?: string;
};

/**
 * Core → plugin: abort in-flight agent work for turnId (or all pending).
 * Does not stop Stick TTS by itself — clients mute locally; this cancels the brain turn.
 */
export type PluginCancel = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "cancel";
  turnId?: string;
};

export type PluginPing = { v: typeof PLUGIN_PROTOCOL_V; type: "ping" };
export type PluginPong = { v: typeof PLUGIN_PROTOCOL_V; type: "pong" };
export type PluginError = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "error";
  code: string;
  message?: string;
};

export type PluginClientFrame =
  | PluginHello
  | PluginSpeak
  | PluginCaption
  | PluginFace
  | PluginStatus
  | PluginPing;
export type PluginServerFrame =
  | PluginHelloOk
  | PluginTurn
  | PluginCancel
  | PluginPong
  | PluginError
  | PluginPing;

export function parsePluginFrame(raw: string): Record<string, unknown> | null {
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== "object") return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}
