import {
  createChatChannelPlugin,
  createChannelPluginBase,
} from "openclaw/plugin-sdk/channel-core";
import type { OpenClawConfig } from "openclaw/plugin-sdk/channel-core";
import { YapBuddyCoreClient, type YapBuddyCreds } from "./client.js";
import type { PluginTurn } from "./protocol.js";

export type ResolvedYapBuddyAccount = YapBuddyCreds & {
  accountId: string;
  enabled: boolean;
};

type ChannelSection = {
  enabled?: boolean;
  coreUrl?: string;
  pluginWsUrl?: string;
  accountId?: string;
  pairToken?: string;
};

function sectionOf(cfg: OpenClawConfig): ChannelSection {
  return ((cfg as { channels?: Record<string, ChannelSection> }).channels?.yapbuddy ??
    {}) as ChannelSection;
}

export function resolveAccount(cfg: OpenClawConfig, _accountId?: string | null): ResolvedYapBuddyAccount {
  const s = sectionOf(cfg);
  if (!s.coreUrl?.trim() || !s.accountId?.trim() || !s.pairToken?.trim()) {
    throw new Error("yapbuddy: coreUrl, accountId, and pairToken are required");
  }
  return {
    enabled: s.enabled !== false,
    coreUrl: s.coreUrl.trim(),
    pluginWsUrl: s.pluginWsUrl?.trim() || undefined,
    accountId: s.accountId.trim(),
    pairToken: s.pairToken.trim(),
  };
}

/** Live client keyed by YapBuddy account id (Core account). */
const clients = new Map<string, YapBuddyCoreClient>();
const pendingTurns = new Map<string, string>(); // openclaw peer → Core turnId

export function getClient(account: ResolvedYapBuddyAccount): YapBuddyCoreClient {
  let c = clients.get(account.accountId);
  if (!c) {
    c = new YapBuddyCoreClient(account);
    c.on("cancel", (frame: { turnId?: string }) => {
      const tid = typeof frame.turnId === "string" ? frame.turnId : "";
      if (tid) {
        pendingTurns.delete(`yapbuddy:${tid}`);
      } else {
        pendingTurns.clear();
      }
      // shortcut: OpenClaw host has no abort API here; drop pending so speak won't bind.
    });
    clients.set(account.accountId, c);
  }
  return c;
}

export function stopAllClients() {
  for (const c of clients.values()) c.stop();
  clients.clear();
  pendingTurns.clear();
}

/**
 * Wire Core `turn` → OpenClaw inbound dispatch.
 * Hosts that expose `api.runtime.dispatchInboundDirectDm` get full agent turns;
 * otherwise we log and expect outbound `message` tool / sendText paths.
 */
export async function handleCoreTurn(
  api: {
    runtime?: {
      dispatchInboundDirectDm?: (opts: Record<string, unknown>) => Promise<unknown>;
    };
    logger?: { info?: (m: string) => void; warn?: (m: string) => void };
  },
  account: ResolvedYapBuddyAccount,
  turn: PluginTurn,
) {
  const peerId = `yapbuddy:${turn.turnId}`;
  pendingTurns.set(peerId, turn.turnId);
  const dispatch = api.runtime?.dispatchInboundDirectDm;
  if (!dispatch) {
    api.logger?.warn?.(
      "yapbuddy: no dispatchInboundDirectDm on host — install a current OpenClaw; proactive speak still works via message tool",
    );
    return;
  }
  const client = getClient(account);
  client.status("Working…", turn.turnId);
  client.face("tool");
  await dispatch({
    channel: "yapbuddy",
    accountId: "default",
    peer: { kind: "direct", id: peerId },
    text: turn.transcript,
    senderId: account.accountId,
    senderName: turn.persona?.displayName ?? "YapBuddy",
    inboundAccessAuthorized: true,
  });
}

export const yapbuddyPlugin = createChatChannelPlugin<ResolvedYapBuddyAccount>({
  base: createChannelPluginBase({
    id: "yapbuddy",
    config: {
      listAccountIds: () => ["default"],
      resolveAccount,
      inspectAccount(cfg: OpenClawConfig, accountId?: string | null) {
        const s = sectionOf(cfg);
        const configured = Boolean(s.coreUrl && s.accountId && s.pairToken);
        return {
          accountId: accountId ?? "default",
          enabled: s.enabled !== false && configured,
          configured,
          tokenStatus: s.pairToken ? "available" : "missing",
        };
      },
    },
    setup: {
      applyAccountConfig: ({
        cfg,
        input,
      }: {
        cfg: OpenClawConfig;
        input: Record<string, unknown>;
      }) => ({
        ...cfg,
        channels: {
          ...(cfg as { channels?: Record<string, unknown> }).channels,
          yapbuddy: {
            ...sectionOf(cfg),
            ...input,
          },
        },
      }),
    },
  }),

  security: {
    dm: {
      channelKey: "yapbuddy",
      resolvePolicy: () => "open",
      resolveAllowFrom: () => ["*"],
      defaultPolicy: "open",
    },
  },

  threading: { topLevelReplyToMode: "none" },

  outbound: {
    attachedResults: {
      channel: "yapbuddy",
      sendText: async (params: { to?: string; text: string }) => {
        const to = String(params.to ?? "");
        const turnId = pendingTurns.get(to) ?? (to.startsWith("yapbuddy:") ? to.slice("yapbuddy:".length) : undefined);
        if (turnId) pendingTurns.delete(to);
        // Prefer live client; resolve from any connected session
        for (const c of clients.values()) {
          if (c.connected) {
            c.speak(params.text, turnId);
            return { messageId: turnId ?? `proactive_${Date.now()}` };
          }
        }
        throw new Error("yapbuddy: plugin WebSocket not connected");
      },
    },
  },
});
