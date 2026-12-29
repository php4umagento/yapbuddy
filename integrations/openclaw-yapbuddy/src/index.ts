import { defineChannelPluginEntry } from "openclaw/plugin-sdk/channel-core";
import {
  getClient,
  handleCoreTurn,
  resolveAccount,
  stopAllClients,
  yapbuddyPlugin,
} from "./channel.js";
import type { PluginTurn } from "./protocol.js";

export { yapbuddyPlugin, resolveAccount };
export { YapBuddyCoreClient } from "./client.js";
export { PLUGIN_PROTOCOL_V, toPluginWsUrl } from "./protocol.js";

type PluginApi = {
  config: unknown;
  logger?: { info?: (m: string) => void; warn?: (m: string) => void };
  registerChannel: (opts: { plugin: unknown }) => void;
  runtime?: {
    dispatchInboundDirectDm?: (opts: Record<string, unknown>) => Promise<unknown>;
  };
  onGatewayStart?: (fn: () => void) => void;
  onGatewayStop?: (fn: () => void) => void;
};

export default defineChannelPluginEntry({
  id: "yapbuddy",
  name: "YapBuddy",
  description: "YapBuddy Stick — outbound WebSocket to Core",
  register(api: PluginApi) {
    api.registerChannel({ plugin: yapbuddyPlugin });
  },
  registerFull(api: PluginApi) {
    api.registerChannel({ plugin: yapbuddyPlugin });

    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      try {
        const account = resolveAccount(api.config as Parameters<typeof resolveAccount>[0]);
        if (!account.enabled) return;
        const client = getClient(account);
        client.on("turn", (turn: PluginTurn) => {
          void handleCoreTurn(api, account, turn).catch((err: unknown) => {
            api.logger?.warn?.(`yapbuddy: turn failed: ${String(err)}`);
            client.speak("Sorry, I hit a snag.", turn.turnId);
          });
        });
        client.on("online", () => api.logger?.info?.("yapbuddy: plugin online"));
        client.on("offline", () => api.logger?.info?.("yapbuddy: plugin offline"));
        client.start();
      } catch (err) {
        api.logger?.warn?.(`yapbuddy: not started: ${String(err)}`);
      }
    };

    // Prefer gateway lifecycle hooks when present; otherwise start immediately.
    if (typeof api.onGatewayStart === "function") {
      api.onGatewayStart(start);
      api.onGatewayStop?.(() => {
        stopAllClients();
        started = false;
      });
    } else {
      start();
    }
  },
});
