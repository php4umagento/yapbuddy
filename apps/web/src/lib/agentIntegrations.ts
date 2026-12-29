export const AGENT_SETUP_PATH = "/setup/integrations";

export const AGENT_PLUGIN_SOURCE = {
  hermes: "/integrations/yapbuddy-hermes-source.tar.gz",
  openclaw: "/integrations/yapbuddy-openclaw-source.tar.gz",
} as const;

export const AGENT_INTEGRATIONS = [
  {
    id: "hermes",
    name: "Hermes Agent",
    url: "https://hermesagent.com/",
    logo: "/integrations/hermes.png",
    source: AGENT_PLUGIN_SOURCE.hermes,
    description: "landing.agentsHermes",
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    url: "https://openclaw.ai/",
    logo: "/integrations/openclaw.svg",
    source: AGENT_PLUGIN_SOURCE.openclaw,
    description: "landing.agentsOpenClaw",
  },
  {
    id: "pipedream",
    name: "Pipedream",
    url: "https://pipedream.com/connect",
    logo: "/integrations/pipedream.png",
    description: "landing.agentsPipedream",
  },
] as const;
