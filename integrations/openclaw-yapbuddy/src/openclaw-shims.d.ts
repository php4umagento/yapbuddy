/** Ambient shims so this package typechecks without openclaw installed locally. */

declare module "openclaw/plugin-sdk/channel-core" {
  export type OpenClawConfig = Record<string, unknown>;

  export function createChannelPluginBase(opts: Record<string, unknown>): Record<string, unknown>;
  export function createChatChannelPlugin<T>(opts: Record<string, unknown>): Record<string, unknown>;
  export function defineChannelPluginEntry(opts: Record<string, unknown>): unknown;
  export function defineSetupPluginEntry(plugin: unknown): unknown;
}

declare module "openclaw/plugin-sdk/channel-secret-basic-runtime" {
  export function createSimpleChannelSecretContract(opts: Record<string, unknown>): {
    secretTargetRegistryEntries: unknown;
    collectRuntimeConfigAssignments: unknown;
  };
}
