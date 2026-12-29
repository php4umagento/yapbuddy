import {
  createEchoPlugin,
  type BuddyPlugin,
  type BuddyPluginContext,
} from "@yapbuddy/plugin-sdk";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { approvals } from "../db/schema.js";
import { id } from "../util/id.js";
import { createWebSearchPlugin } from "./webSearch.js";

export class PluginRuntime {
  private plugins = new Map<string, BuddyPlugin>();

  constructor(
    private db: Db,
    opts?: { serperApiKey?: string },
  ) {
    this.register(createEchoPlugin());
    // First-party mail plugin killed — email via Hermes/OpenClaw/Pipedream.
    if (opts?.serperApiKey) {
      this.register(createWebSearchPlugin(opts.serperApiKey));
    }
  }

  register(plugin: BuddyPlugin) {
    this.plugins.set(plugin.id, plugin);
  }

  list() {
    return [...this.plugins.values()].map((p) => ({
      id: p.id,
      capabilities: p.capabilities,
      tools: p.tools,
      /** live = wired into product paths; stub = scaffold only */
      status: p.id === "web_search" ? ("live" as const) : ("stub" as const),
    }));
  }

  async execute(
    pluginId: string,
    toolName: string,
    args: Record<string, unknown>,
    ctx: Omit<BuddyPluginContext, "requestApproval" | "getSecret"> & {
      onApprovalRequest?: (approvalId: string, summary: string, details?: string) => void;
    },
  ) {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error(`plugin not found: ${pluginId}`);
    const tool = plugin.tools.find((t) => t.name === toolName);
    if (!tool) throw new Error(`tool not found: ${toolName}`);

    const requestApproval = async (summary: string, details?: string) => {
      if (tool.sideEffect !== "write") return true;
      const approvalId = id("appr");
      await this.db.insert(approvals).values({
        id: approvalId,
        accountId: ctx.accountId,
        pluginId,
        summary,
        details,
        status: "pending",
      });
      ctx.onApprovalRequest?.(approvalId, summary, details);
      // Phase 1: auto-deny until client responds; real wait via ApprovalWaiter in gateway
      return false;
    };

    const fullCtx: BuddyPluginContext = {
      accountId: ctx.accountId,
      buddyId: ctx.buddyId,
      requestApproval,
      getSecret: async () => null,
    };
    return plugin.execute(toolName, args, fullCtx);
  }

  /** Only resolves an approval that belongs to `accountId`. */
  async resolveApproval(accountId: string, approvalId: string, accept: boolean) {
    await this.db
      .update(approvals)
      .set({ status: accept ? "accepted" : "denied", resolvedAt: new Date() })
      .where(and(eq(approvals.id, approvalId), eq(approvals.accountId, accountId)));
  }
}
