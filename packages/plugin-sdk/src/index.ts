import { z } from "zod";

export const toolDefSchema = z.object({
  name: z.string(),
  description: z.string(),
  sideEffect: z.enum(["none", "read", "write"]),
  parameters: z.record(z.string(), z.unknown()).optional(),
});
export type ToolDef = z.infer<typeof toolDefSchema>;

export interface BuddyPluginContext {
  accountId: string;
  buddyId: string;
  requestApproval: (summary: string, details?: string) => Promise<boolean>;
  getSecret: (key: string) => Promise<string | null>;
}

export interface BuddyPlugin {
  id: string;
  capabilities: Array<"read" | "write">;
  tools: ToolDef[];
  execute: (
    toolName: string,
    args: Record<string, unknown>,
    ctx: BuddyPluginContext,
  ) => Promise<unknown>;
}

export function createEchoPlugin(): BuddyPlugin {
  return {
    id: "echo",
    capabilities: ["read"],
    tools: [
      {
        name: "echo",
        description: "Echo a string back (dev stub)",
        sideEffect: "none",
      },
    ],
    async execute(toolName, args) {
      if (toolName !== "echo") throw new Error(`unknown tool ${toolName}`);
      return { echo: String(args.message ?? "") };
    },
  };
}
