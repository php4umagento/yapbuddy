import type { BrainBackend, BrainDirection, Persona } from "@yapbuddy/protocol";
import type { AccountBrain } from "../services/persona.js";
import { backendConfigured } from "../services/persona.js";
import { postSpeechWebhook, yapbuddyTestPayload } from "./outboundSpeech.js";
import { DEFAULT_PIPEDREAM_MCP_URL, testPipedreamOAuth } from "./pipedream.js";
import type { PluginSessionHub } from "./pluginSession.js";
import type { PluginBackend } from "./pluginProtocol.js";

export type AgentTestResult = {
  ok: boolean;
  backend: BrainBackend;
  direction: BrainDirection;
  detail: string;
  status?: number;
  pluginOnline?: boolean;
};

/**
 * Reachability check for Account → Brain Test.
 * Uses saved credentials; `backend`/`direction` come from the UI selection.
 */
export async function testAccountAgent(opts: {
  accountId: string;
  buddyId: string;
  brain: AccountBrain;
  backend: BrainBackend;
  direction: BrainDirection;
  persona: Persona;
  plugins?: PluginSessionHub | null;
  allowPrivateWebhooks: boolean;
  pipedreamMcpUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<AgentTestResult> {
  const { backend } = opts;
  const direction = backend === "buddy" ? "two_way" : opts.direction;
  const base = { backend, direction };

  if (backend === "buddy") {
    return { ...base, ok: true, detail: "buddy_ready" };
  }

  const needsUrl = backend === "webhook" || direction === "one_way";
  if (needsUrl) {
    return testWebhook(opts, base);
  }

  if (backend === "hermes" || backend === "openclaw") {
    return testPlugin(opts, backend, base);
  }

  return testPipedream(opts, base);
}

async function testWebhook(
  opts: {
    accountId: string;
    buddyId: string;
    brain: AccountBrain;
    persona: Persona;
    allowPrivateWebhooks: boolean;
    fetchImpl?: typeof fetch;
  },
  base: { backend: BrainBackend; direction: BrainDirection },
): Promise<AgentTestResult> {
  const url = opts.brain.webhookUrl.trim();
  if (!url) return { ...base, ok: false, detail: "not_configured" };

  const res = await postSpeechWebhook({
    url,
    secret: opts.brain.webhookSecret,
    payload: yapbuddyTestPayload({
      accountId: opts.accountId,
      buddyId: opts.buddyId,
      persona: opts.persona,
    }),
    allowPrivate: opts.allowPrivateWebhooks,
    event: "test",
    fetchImpl: opts.fetchImpl,
  });
  if (res.ok) return { ...base, ok: true, detail: "webhook_ok", status: res.status };
  return { ...base, ok: false, detail: res.error ?? "webhook_failed", status: res.status };
}

function testPlugin(
  opts: {
    accountId: string;
    brain: AccountBrain;
    plugins?: PluginSessionHub | null;
  },
  backend: PluginBackend,
  base: { backend: BrainBackend; direction: BrainDirection },
): AgentTestResult {
  if (!backendConfigured(backend, opts.brain)) {
    return { ...base, ok: false, detail: "not_configured", pluginOnline: false };
  }
  const online = Boolean(opts.plugins?.isOnline(opts.accountId, backend));
  return {
    ...base,
    ok: online,
    detail: online ? "plugin_online" : "plugin_offline",
    pluginOnline: online,
  };
}

async function testPipedream(
  opts: {
    brain: AccountBrain;
    pipedreamMcpUrl?: string;
    fetchImpl?: typeof fetch;
  },
  base: { backend: BrainBackend; direction: BrainDirection },
): Promise<AgentTestResult> {
  if (!backendConfigured("pipedream", opts.brain)) {
    return { ...base, ok: false, detail: "not_configured" };
  }
  const result = await testPipedreamOAuth(
    {
      clientId: opts.brain.pipedreamClientId,
      clientSecret: opts.brain.pipedreamClientSecret ?? "",
      projectId: opts.brain.pipedreamProjectId,
      environment: opts.brain.pipedreamEnvironment,
      mcpUrl: opts.pipedreamMcpUrl ?? DEFAULT_PIPEDREAM_MCP_URL,
    },
    opts.fetchImpl ?? fetch,
  );
  if (result.ok) return { ...base, ok: true, detail: "pipedream_ok" };
  return { ...base, ok: false, detail: result.detail };
}
