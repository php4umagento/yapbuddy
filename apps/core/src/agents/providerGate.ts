import type { BrainBackend, BrainDirection } from "@yapbuddy/protocol";
import type { AgentProviderId } from "./types.js";

export type InboundGateError = "provider_mismatch" | "one_way";

/**
 * Inbound speak / caption / face is exclusive to the account's selected backend,
 * and only when that backend is two-way. `callers` = providers the request authenticated as.
 * Profile / node descriptor / status stay ungated (ops + discovery).
 */
export function inboundGate(
  brain: { backend: BrainBackend; direction: BrainDirection },
  callers: readonly AgentProviderId[],
): InboundGateError | null {
  if (brain.backend === "buddy" || !callers.includes(brain.backend)) return "provider_mismatch";
  if (brain.direction === "one_way") return "one_way";
  return null;
}
