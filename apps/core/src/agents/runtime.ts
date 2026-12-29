import type { Env } from "@yapbuddy/config";
import type { BrainBackend, BrainDirection, Persona } from "@yapbuddy/protocol";
import { createOpenAiLlm } from "../voice/adapters/openai.js";
import type { LlmAdapter } from "../voice/types.js";
import { pickSpeak, speakLang } from "../voice/speakLang.js";
import { postSpeechWebhook, speechAckLine, yapbuddySpeechPayload } from "./outboundSpeech.js";
import { createPipedreamChannel, DEFAULT_PIPEDREAM_MCP_URL, pipedreamConfigured } from "./pipedream.js";
import type { PluginSessionHub } from "./pluginSession.js";
import type { PluginBackend } from "./pluginProtocol.js";
import {
  EMPTY_AGENT_CREDS,
  type AccountAgentCreds,
  type AgentChannel,
  type AgentTurnInput,
  type AgentTurnResult,
} from "./types.js";

type TwoWayAgent = "hermes" | "openclaw" | "pipedream";

export type RoutedTurnResult = AgentTurnResult & {
  /** Core-authored line (one-way ack / delivery error) — not remote content. */
  local?: true;
};

/**
 * Routes PTT turns by the account's backend × direction.
 * Hermes/OpenClaw two-way → outbound plugin session (Telegram-style).
 * Pipedream → Core LLM + MCP. One-way / webhook → yapbuddy.speech JSON.
 */
export class AgentRuntime {
  private llm: LlmAdapter | null;
  private homeAssistant?: string;
  private allowPrivateWebhooks: boolean;
  private pipedreamMcpUrl: string;
  private fetchImpl?: typeof fetch;
  private plugins: PluginSessionHub | null;

  constructor(
    env: Env,
    deps: {
      llm?: LlmAdapter | null;
      fetchImpl?: typeof fetch;
      plugins?: PluginSessionHub | null;
    } = {},
  ) {
    this.llm =
      deps.llm !== undefined
        ? deps.llm
        : env.OPENAI_API_KEY && env.VOICE_MOCK !== "1"
          ? createOpenAiLlm(env.OPENAI_API_KEY)
          : null;
    if (env.DEPLOY_MODE === "selfhosted") this.homeAssistant = env.HOME_ASSISTANT_WEBHOOK_URL;
    this.allowPrivateWebhooks = env.WEBHOOK_ALLOW_PRIVATE === "1";
    this.pipedreamMcpUrl = env.PIPEDREAM_MCP_URL ?? DEFAULT_PIPEDREAM_MCP_URL;
    this.fetchImpl = deps.fetchImpl;
    this.plugins = deps.plugins ?? null;
  }

  setLanguageModel(llm: LlmAdapter | null) { this.llm = llm; }

  setPluginHub(hub: PluginSessionHub) {
    this.plugins = hub;
  }

  /** Abort in-flight Hermes/OpenClaw plugin turns (brain cancel — not Stick TTS mute). */
  cancelPendingPluginTurns(accountId: string) {
    this.plugins?.cancelPending(accountId);
  }

  status() {
    return {
      hermes: true,
      openclaw: true,
      pipedream: true,
      webhook: true,
      perAccount: true,
      pluginOutbound: true,
      pipedreamLlm: Boolean(this.llm),
      openclawNodeApis: true,
    };
  }

  configured(backend: BrainBackend, creds: Partial<AccountAgentCreds> = {}): boolean {
    if (backend === "buddy" || backend === "webhook") return true;
    if (backend === "hermes" || backend === "openclaw") {
      return Boolean(creds.agentPairToken);
    }
    return Boolean(
      this.pipedreamChannel({ ...EMPTY_AGENT_CREDS, ...creds }),
    );
  }

  private pipedreamChannel(creds: AccountAgentCreds): AgentChannel | null {
    const pd = {
      clientId: creds.pipedreamClientId,
      clientSecret: creds.pipedreamClientSecret ?? "",
      projectId: creds.pipedreamProjectId,
      environment: creds.pipedreamEnvironment,
      mcpUrl: this.pipedreamMcpUrl,
    };
    if (!pipedreamConfigured(pd)) return null;
    return createPipedreamChannel(pd, { llm: this.llm, fetchImpl: this.fetchImpl });
  }

  async completeTurn(
    opts: AgentTurnInput & {
      accountId: string;
      buddyId: string;
      backend: Exclude<BrainBackend, "buddy">;
      direction: BrainDirection;
      webhook?: { url: string; secret: string | null };
      creds?: Partial<AccountAgentCreds>;
    },
  ): Promise<RoutedTurnResult> {
    if (opts.direction === "one_way" || opts.backend === "webhook") {
      return this.deliverSpeech(opts, opts.direction === "two_way");
    }

    if (opts.backend === "hermes" || opts.backend === "openclaw") {
      return this.pluginTurn(opts.backend, opts);
    }

    const ch = this.pipedreamChannel({ ...EMPTY_AGENT_CREDS, ...opts.creds });
    if (!ch) return { replyText: notConfiguredLine(opts.persona, "pipedream"), source: "fallback" };
    return ch.completeTurn(opts);
  }

  private async pluginTurn(
    backend: PluginBackend,
    opts: AgentTurnInput & { accountId: string; persona: Persona },
  ): Promise<RoutedTurnResult> {
    if (!this.plugins) {
      return { replyText: pluginOfflineLine(opts.persona, backend), source: "fallback", local: true };
    }
    const res = await this.plugins.requestTurn({
      accountId: opts.accountId,
      backend,
      transcript: opts.transcript,
      persona: opts.persona,
      profile: opts.profile,
    });
    if (!res.ok) {
      if (res.error === "offline") {
        return { replyText: pluginOfflineLine(opts.persona, backend), source: "fallback", local: true };
      }
      return { replyText: pluginFailLine(opts.persona, backend), source: "fallback", local: true };
    }
    return { replyText: res.text.slice(0, 500), source: backend };
  }

  private async deliverSpeech(
    opts: AgentTurnInput & {
      accountId: string;
      buddyId: string;
      webhook?: { url: string; secret: string | null };
    },
    readReply: boolean,
  ): Promise<RoutedTurnResult> {
    const url = opts.webhook?.url?.trim() ?? "";
    if (!url) return { replyText: speechAckLine(opts.persona, "missing_url"), source: "fallback", local: true };
    const res = await postSpeechWebhook({
      url,
      secret: opts.webhook?.secret,
      payload: yapbuddySpeechPayload({
        accountId: opts.accountId,
        buddyId: opts.buddyId,
        transcript: opts.transcript,
        persona: opts.persona,
        profile: opts.profile,
      }),
      allowPrivate: this.allowPrivateWebhooks || url === this.homeAssistant,
      readReply,
      fetchImpl: this.fetchImpl,
    });
    console.log(
      JSON.stringify({
        msg: "speech_webhook",
        accountId: opts.accountId,
        ok: res.ok,
        status: res.status,
        error: res.error,
        twoWay: readReply,
      }),
    );
    if (!res.ok) return { replyText: speechAckLine(opts.persona, "unreachable"), source: "fallback", local: true };
    if (readReply && res.replyText) return { replyText: res.replyText.slice(0, 500), source: "webhook" };
    return { replyText: speechAckLine(opts.persona, "sent"), source: "webhook", local: true };
  }
}

function notConfiguredLine(persona: Persona, backend: TwoWayAgent): string {
  const name = backend === "hermes" ? "Hermes" : backend === "openclaw" ? "OpenClaw" : "Pipedream";
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en: `Agent mode is on, but ${name} isn't set up. Add it on your Account page.`,
    pl: `Tryb agent włączony, ale ${name} nie jest ustawiony. Dodaj go na stronie konta.`,
    fr: `Mode agent activé, mais ${name} n'est pas configuré. Ajoute-le dans ton compte.`,
    es: `Modo agente activo, pero ${name} no está configurado. Agrégalo en tu cuenta.`,
  });
}

function pluginOfflineLine(persona: Persona, backend: PluginBackend): string {
  const name = backend === "hermes" ? "Hermes" : "OpenClaw";
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en: `${name} plugin isn't connected. Open ${name} with the YapBuddy plugin, then try again.`,
    pl: `Wtyczka ${name} nie jest połączona. Uruchom ${name} z wtyczką YapBuddy i spróbuj ponownie.`,
    fr: `Le plugin ${name} n'est pas connecté. Ouvre ${name} avec le plugin YapBuddy, puis réessaie.`,
    es: `El plugin de ${name} no está conectado. Abre ${name} con el plugin YapBuddy e inténtalo de nuevo.`,
  });
}

function pluginFailLine(persona: Persona, backend: PluginBackend): string {
  const name = backend === "hermes" ? "Hermes" : "OpenClaw";
  return pickSpeak(speakLang(persona.speakingLanguage), {
    en: `${name} didn't answer in time. Check the plugin and try again.`,
    pl: `${name} nie odpowiedział na czas. Sprawdź wtyczkę i spróbuj ponownie.`,
    fr: `${name} n'a pas répondu à temps. Vérifie le plugin et réessaie.`,
    es: `${name} no respondió a tiempo. Revisa el plugin e inténtalo de nuevo.`,
  });
}
