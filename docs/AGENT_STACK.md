# Agent stack happy path (Hermes / OpenClaw / Pipedream / Webhook)

YapBuddy is a **character body** (voice, face, memory, billing). Home Assistant, Spotify, Slack and other life integrations live in an **agent backend** — not as first-party Core plugins (ADR 0012, ADR 0010).

**Full install steps** (Hermes / OpenClaw / Pipedream + Account fields + inbound curl): [AGENT_SETUP.md](AGENT_SETUP.md).

## Pick one backend × direction (Account → Brain)

Everything in **Needs** is entered on the Account page and stored per account — nothing goes in Core `.env`.

| Backend | Use when | Needs (Account page) |
|---|---|---|
| **Buddy** (default) | Banter, weather, search — lowest latency | nothing |
| **Hermes** | You run Hermes with HA / music / MCP tools | YapBuddy plugin + pair token ([AGENT_SETUP.md](AGENT_SETUP.md)) |
| **OpenClaw** | You run an OpenClaw gateway | YapBuddy channel plugin + pair token |
| **Pipedream** | You want thousands of apps without self-hosting an agent | Your Pipedream Connect client ID / secret / project ID (Core also needs `OPENAI_API_KEY`) |
| **Webhook** | DIY: n8n, Make, Zapier, your own code | a URL (+ optional secret) |

**Direction** (not shown for Buddy):

- **Two-way** (default for agents): you ask, the backend answers, the buddy speaks it. The same backend may push speak/caption/face to the Stick.
- **One-way** (default for Webhook): your speech is sent out as `yapbuddy.speech` JSON; the buddy just says "Sent." and never reads the response.

Only the selected backend can push speech, and only when two-way — anything else gets `403`.

PTT audio always enters YapBuddy WS. The Stick never talks to an agent or webhook directly. Hermes/OpenClaw plugins dial Core outbound (`WS /ws/agents/plugin`).

## Self-host Compose sketch

1. Run YapBuddy Compose as usual ([SELF_HOSTING.md](SELF_HOSTING.md)).
2. Run Hermes or OpenClaw at home with the YapBuddy plugin (or nothing for Pipedream / Webhook).
3. Core `.env` stays infra-only. For private **webhook** URLs on Compose/LAN:

```env
WEBHOOK_ALLOW_PRIVATE=1   # allow account webhook URLs on private / loopback networks (lab / self-host only)
```

4. Account → Brain → pick the backend (+ direction):
   - **Hermes / OpenClaw:** Save → copy pair token + Core URL into the plugin; wait for **Plugin connected**.
   - **Pipedream:** Connect client ID, secret, project ID; then **Connect apps**.
   - **Webhook (or any one-way):** URL + optional secret.

Upgrading from env-configured agents: legacy `HERMES_*` / `OPENCLAW_*` / `PIPEDREAM_*` on Core are copied once into accounts that already selected that backend with empty fields, then can be removed from `.env`. Home URL fields for Hermes/OpenClaw are obsolete — use plugins.

## Music & Home Assistant (recommended paths)

| Goal | Path |
|---|---|
| "Skip this track" / "turn off the lights" (user asks) | two-way Hermes / OpenClaw / Pipedream → tools → reply TTS'd as buddy |
| Log a thought / fire an automation, no answer needed | one-way → `yapbuddy.speech` to your URL |
| "Song changed" / doorbell / motion (event) | selected two-way backend → `POST /api/agents/invoke` `speak` |
| Banter, weather, search | Buddy (fast) |

## HTTP (inbound)

| Path | Who calls |
|---|---|
| `WS /ws/agents/plugin` | Hermes/OpenClaw YapBuddy plugins (outbound) |
| `POST /api/agents/invoke` | Selected two-way backend → speak / caption / face |
| `POST /api/agents/hermes/notify` | Legacy alias (speak) |
| `POST /api/agents/openclaw/node/invoke` | Legacy alias |
| `POST /api/agents/pipedream/webhook` | Pipedream workflows (HMAC `x-pd-signature` with the account's Pipedream webhook secret) |
| `GET /api/agents/openclaw/node?accountId=…` | Capability descriptor |
| `GET /api/agents/profile?accountId=…` | The account's agent: onboarding profile |

Inbound HTTP authenticates with **that account's** pair token / webhook / Pipedream secret. Plugins can also `speak` on the WS. Auth details: [AGENTS.md](AGENTS.md).

## Explicitly not in Core

No first-party Home Assistant, Spotify, Obsidian, Slack or GitHub connectors. Bring those via an agent backend.

## Latency

- Buddy: lowest TTFA.
- Two-way agent: + backend RTT (filler TTS while waiting). Pipedream adds MCP handshake + up to 3 tool rounds.
- One-way: one short POST (≤8 s timeout) + a one-word ack, no filler.
- Inbound `speak`: one Core TTS hop onto live Stick — best for proactive home events.
