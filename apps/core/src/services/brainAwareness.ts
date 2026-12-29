import type { BrainBackend, BrainDirection } from "@yapbuddy/protocol";
import { backendConfigured, type AccountBrain } from "./persona.js";

export type PluginOnlineSnapshot = { hermes: boolean; openclaw: boolean };

export type BrainAwarenessSnapshot = {
  brain: AccountBrain;
  pluginOnline: PluginOnlineSnapshot;
  /** Buddy-mode web search preference (persona). */
  webSearchEnabled?: boolean;
};

const BLURBS: Record<BrainBackend, string> = {
  buddy:
    "local Stick brain — you answer yourself; weather and web search when enabled and available",
  hermes:
    "Hermes agent via the YapBuddy plugin — when selected and the plugin is online, Hermes answers and you speak it",
  openclaw:
    "OpenClaw agent via the YapBuddy plugin — when selected and the plugin is online, OpenClaw answers and you speak it",
  pipedream:
    "Pipedream — Core LLM plus the user's Pipedream Connect apps/tools when credentials are set",
  webhook:
    "Webhook — user speech JSON posts to their URL; one-way ack or optional speak reply",
};

function statusLine(
  backend: BrainBackend,
  active: BrainBackend,
  brain: AccountBrain,
  online: PluginOnlineSnapshot,
): string {
  const isActive = backend === active;
  const configured =
    backend === "webhook"
      ? Boolean(brain.webhookUrl)
      : backendConfigured(backend, brain);
  let live = "";
  if (backend === "hermes") live = online.hermes ? "; plugin online" : "; plugin offline";
  if (backend === "openclaw") live = online.openclaw ? "; plugin online" : "; plugin offline";
  if (backend === "webhook" && !brain.webhookUrl) live = "; URL missing";
  if (backend === "pipedream" && !backendConfigured("pipedream", brain)) live = "; not configured";
  const flag = isActive ? "ACTIVE" : configured ? "available" : "not set up";
  return `${backend}: ${flag}${live} — ${BLURBS[backend]}`;
}

/**
 * Spoken-safe self-knowledge for brain connections. Inject into buddy-mode system prompts only.
 */
export function brainAwarenessBlock(snap: BrainAwarenessSnapshot): string {
  const { brain, pluginOnline } = snap;
  const active = brain.backend;
  const direction: BrainDirection = brain.direction;
  const search =
    snap.webSearchEnabled === false
      ? "Web search is off for this buddy."
      : "Web search may run in buddy mode when the question needs live facts.";
  const lines = (["buddy", "hermes", "openclaw", "pipedream", "webhook"] as BrainBackend[]).map(
    (b) => statusLine(b, active, brain, pluginOnline),
  );
  return [
    "Brain connections (use when asked what you connect to, or whether Hermes/OpenClaw/Pipedream/webhook is on; pair with capability pitch when they ask what you can do):",
    `Right now the active brain is ${active}` +
      (active === "buddy" ? "." : ` (${direction}).`),
    ...lines,
    search,
    "You also have buddy-mode tools: weather, personal ledgers, jokes/banter, local time/date, voice character switch, Stick battery, light memory facts, and optional proactive check-ins.",
    "Never invent tools or claim a connection is live when the status says offline or not set up.",
    "If they need to wire something up, tell them to use Account → Brain in the app.",
  ].join(" ");
}
