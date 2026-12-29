import type { BuddyPlugin } from "@yapbuddy/plugin-sdk";

/**
 * @deprecated Killed 2026-12-01 — no first-party Gmail/mail plugin.
 * Email side effects belong on Hermes / OpenClaw / Pipedream.
 * Kept only so old imports/docs references resolve; not registered in PluginRuntime.
 */
export function createMailPlugin(): BuddyPlugin {
  return {
    id: "mail",
    capabilities: ["read", "write"],
    tools: [],
    async execute() {
      throw new Error("mail_plugin_killed");
    },
  };
}
