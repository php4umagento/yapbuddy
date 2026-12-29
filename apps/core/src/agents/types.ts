import type { AgentBackend, Persona } from "@yapbuddy/protocol";

/** Two-way agent providers + the per-account webhook (ADR 0012). */
export type AgentProviderId = AgentBackend;

/** Durable user profile from memory / onboarding (sent to every agent backend). */
export type AgentUserProfile = {
  name: string;
  homeCity: string;
  likes: string;
  dislikes: string;
  onboardingStatus: string;
};

/** Per-account agent connection settings (Account UI). Never Core env, never the Stick protocol. */
export type AccountAgentCreds = {
  /** Hermes/OpenClaw plugins authenticate with this (outbound WS + invoke). */
  agentPairToken: string | null;
  /** @deprecated Plugin-only — kept for DB compat; unused for PTT. */
  hermesBaseUrl: string;
  hermesApiToken: string | null;
  /** @deprecated Plugin-only — kept for DB compat; unused for PTT. */
  openclawGatewayUrl: string;
  openclawGatewayToken: string | null;
  pipedreamClientId: string;
  pipedreamClientSecret: string | null;
  pipedreamProjectId: string;
  pipedreamEnvironment: "development" | "production";
  /** HMAC key for inbound POST /api/agents/pipedream/webhook (x-pd-signature). */
  pipedreamWebhookSecret: string | null;
};

export const EMPTY_AGENT_CREDS: AccountAgentCreds = {
  agentPairToken: null,
  hermesBaseUrl: "",
  hermesApiToken: null,
  openclawGatewayUrl: "",
  openclawGatewayToken: null,
  pipedreamClientId: "",
  pipedreamClientSecret: null,
  pipedreamProjectId: "",
  pipedreamEnvironment: "development",
  pipedreamWebhookSecret: null,
};

export type AgentTurnResult = {
  replyText: string;
  source: "hermes" | "openclaw" | "pipedream" | "webhook" | "fallback";
};

export type AgentProgress = {
  type: "searching";
  text: string;
};

export type AgentTurnInput = {
  transcript: string;
  persona: Persona;
  profile?: AgentUserProfile;
  /** Pipedream externalUserId; webhook payload. */
  accountId?: string;
  onProgress?: (event: AgentProgress) => Promise<void>;
};

/** Two-way external brain (pull). Push is HTTP → speakToAccount / invoke. */
export type AgentChannel = {
  readonly id: AgentProviderId;
  configured: boolean;
  completeTurn(opts: AgentTurnInput): Promise<AgentTurnResult>;
};

export type AgentNotifyPayload = {
  accountId?: string;
  email?: string;
  text: string;
  card?: string;
};
