import { createSimpleChannelSecretContract } from "openclaw/plugin-sdk/channel-secret-basic-runtime";

const channelSecrets = createSimpleChannelSecretContract({
  channelKey: "yapbuddy",
  label: "YapBuddy",
  accountFields: ["pairToken"],
  channelFields: ["pairToken"],
  mode: "account-inheritance",
});

export const { secretTargetRegistryEntries, collectRuntimeConfigAssignments } = channelSecrets;
