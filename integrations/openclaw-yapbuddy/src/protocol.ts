/** Shared YapBuddy ↔ plugin WebSocket frames (v1). Keep in sync with Core pluginProtocol. */

export const PLUGIN_PROTOCOL_V = 1 as const;

export type PluginHello = {
  v: typeof PLUGIN_PROTOCOL_V;
  type: "hello";
  backend: "openclaw";
  accountId: string;
  token: string;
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
  turnId?: string;
  text: string;
};

export function toPluginWsUrl(coreUrl: string, override?: string): string {
  if (override?.trim()) return override.trim().replace(/\/$/, "");
  const base = coreUrl.trim().replace(/\/$/, "");
  if (base.startsWith("ws://") || base.startsWith("wss://")) {
    return base.includes("/ws/agents/plugin") ? base : `${base}/ws/agents/plugin`;
  }
  const ws = base.replace(/^http/, "ws");
  return `${ws}/ws/agents/plugin`;
}
