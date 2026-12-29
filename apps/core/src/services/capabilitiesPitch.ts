import type { BrainAwarenessSnapshot } from "./brainAwareness.js";
import { backendConfigured } from "./persona.js";

/**
 * “What can you do?” / capability promo asks — buddy should pitch real features.
 */
const CAPABILITIES_ASK =
  /(?<!\p{L})(what can you (?:do|help(?:\s+with)?|offer)|what(?:'s| is) your (?:job|role|purpose)|how can you help|what are you (?:good|useful) for|your capabilities|what do you (?:support|offer)|co (?:ty )?(?:umiesz|potrafisz|możesz)|do czego (?:mi )?(?:się )?przydasz|w czym (?:mi )?(?:pomo[żz]esz|możesz)|jak (?:mi )?możesz pom[oó]c|pom[oó]c(?:ysz)? mi|que peux[- ]tu|qu[' ]est[- ]ce que tu (?:sais|peux)|à quoi tu sers|qué puedes(?:\s+hacer)?|en qué (?:me )?ayudas|क्या कर सकते|क्या मदद|तुम क्या कर)/iu;

export function isCapabilitiesAsk(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 3) return false;
  return CAPABILITIES_ASK.test(t);
}

/**
 * System-prompt block for capability questions. Spoken replies stay short — pitch
 * 2–3 concrete uses, stay in character, invite a try. Honest about offline brains.
 */
export function capabilitiesPitchBlock(snap?: BrainAwarenessSnapshot): string {
  const searchOn = snap?.webSearchEnabled !== false;
  const brain = snap?.brain;
  const online = snap?.pluginOnline ?? { hermes: false, openclaw: false };
  const active = brain?.backend ?? "buddy";

  const hermesConfigured = brain ? backendConfigured("hermes", brain) : false;
  const openclawConfigured = brain ? backendConfigured("openclaw", brain) : false;
  const pipedreamConfigured = brain ? backendConfigured("pipedream", brain) : false;
  const webhookConfigured = Boolean(brain?.webhookUrl);

  const features: string[] = [
    "pocket character companion — Stick face + voice, or Talk in the web app without hardware",
    "banter, company, and jokes in your fixed tone (rude/funny/kind/sarcastic/grumpy)",
    "tell local time and date (Account quiet-hours timezone)",
    "weather for a named city, or home city when set on Account",
    "personal ledgers — named books for water, calories, spend, habits; smart book guess; ~30 days then wiped; undo/query by voice",
    "light memory — remember name, city, likes/dislikes/people (Account → Memory; editable/forgettable)",
    "voice character switch — animal, gender, or tone ('switch to a fox', 'switch gender', 'be rude')",
  ];
  features.push(
    "Stick battery level when they ask (and the device is connected)",
    "Stick power off — double-press the left side button (front button wakes); say so if they ask how to switch you off",
    "optional proactive pings / daily check-in (weather or news brief) with quiet hours — Account settings",
  );

  if (searchOn) {
    features.push(
      "web search for live facts — news, scores, prices, distances, 'look this up online'",
    );
  } else {
    features.push("web search exists but is off for this buddy — say so if they ask; they can enable it on Account");
  }

  const agentBits: string[] = [];
  if (active === "hermes") {
    agentBits.push(
      online.hermes
        ? "Hermes is ACTIVE and online — home automation, music, MCP tools; you are the voice/face"
        : "Hermes is selected but the plugin is offline — say so and point to Account → Brain",
    );
  } else if (hermesConfigured) {
    agentBits.push(
      "Hermes is set up — select it on Account → Brain for agent tools (plugin must be online)",
    );
  } else {
    agentBits.push(
      "Hermes (optional) — self-hosted agent for lights, music, home jobs, MCP; Account → Brain",
    );
  }

  if (active === "openclaw") {
    agentBits.push(
      online.openclaw
        ? "OpenClaw is ACTIVE and online — skills/tools/nodes via your voice"
        : "OpenClaw is selected but the plugin is offline — say so and point to Account → Brain",
    );
  } else if (openclawConfigured) {
    agentBits.push("OpenClaw is set up — selectable on Account → Brain when the plugin is online");
  } else {
    agentBits.push(
      "OpenClaw (optional) — agent skills, richer workflows, camera/node tools; Account → Brain",
    );
  }

  if (active === "pipedream") {
    agentBits.push(
      "Pipedream is ACTIVE — Connect apps (mail, calendars, SaaS) without a home agent",
    );
  } else if (pipedreamConfigured) {
    agentBits.push("Pipedream is configured — Connect apps without self-hosting an agent");
  } else {
    agentBits.push(
      "Pipedream (optional) — thousands of app integrations via Connect; Account → Brain",
    );
  }

  if (active === "webhook") {
    agentBits.push(
      "Webhook is ACTIVE — speech JSON posts to their URL (n8n/Make/Zapier/custom); one-way or two-way",
    );
  } else if (webhookConfigured) {
    agentBits.push("Webhook URL is set — can pipe speech into their own automations");
  } else {
    agentBits.push(
      "Webhook (optional) — DIY: log a thought or fire an automation from spoken words",
    );
  }

  agentBits.push(
    "Agents can also push speak/caption/face to the Stick (doorbell, job done, song changed) when two-way is on",
  );

  const useCases = [
    // Everyday buddy
    "'tell me a joke' / hang out / 'who are you' → character banter",
    "'what's new' / 'recent changes' → Yap Buddy changelog highlights",
    "'sing' / 'sing a song' → short original [sings] line (no chart lyrics)",
    "'what time is it' / 'what's the date' → local clock",
    "'what's the weather' / 'will it rain in Warsaw' → weather",
    "'how's your battery' (on Stick) → battery level",
    "'how do I turn you off' → double-press left side button (power off); front wakes",
    "'switch to a fox' / 'switch gender' / 'be sarcastic' → character switch",

    "'I live in Kraków' / 'my name is Ana' → memory facts",
    // Ledger
    "'I drank 500ml' / 'log 400 calories for lunch' / 'spent £12 on coffee' → ledger (infers book or uses default)",
    "'how much water today/yesterday' / 'undo last water' / 'log to holiday spend' → ledger query/undo/named book",
    // Search
    searchOn
      ? "'who won the match' / 'GBP to PLN' / 'how far is London to Dartford' / 'look this up' → web search"
      : "'look this up' needs web search on Account",
    // Proactive / surfaces
    "enable 1–2 proactive pings on Account → morning weather/news check-in; quiet hours so nights stay quiet",
    "Talk in the browser with no Stick, or carry the Stick as a pocket face",
    // Agents
    "'skip this track' / 'turn off the kitchen lights' / home jobs → Hermes or OpenClaw when connected",
    "'add this to my todo in Notion/Gmail/…' → Pipedream Connect when set up",
    "'log this thought to my n8n flow' → webhook one-way",
    "doorbell / motion / 'song changed' → agent pushes you to speak on the Stick",
  ].filter(Boolean);

  return [
    "CAPABILITY PITCH (user asked what you can do — you MUST promote real features, in character):",
    `Active brain right now: ${active}.`,
    `You can: ${features.join("; ")}.`,
    `Bigger brains / integrations: ${agentBits.join("; ")}.`,
    `Clever examples to offer (pick what fits; do not read the whole list): ${useCases.join("; ")}.`,
    "Speak briefly (a few short sentences): pick 2–3 highlights that sound useful for a real day, invite them to try one thing now ('want to log water, check the weather, or wire Hermes?').",
    "Rotate which features you mention across conversations — do not always lead with the same two.",
    "Do not claim Hermes/OpenClaw/Pipedream is live unless status says so; point to Account → Brain to connect.",
    "Never say you are a generic chatbot with no tools.",
  ].join(" ");
}
