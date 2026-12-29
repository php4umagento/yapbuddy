# Agent I/O (backend × direction)

See ADR 0012 (extends ADR 0010), the self-host happy path [AGENT_STACK.md](AGENT_STACK.md), and the **step-by-step install guide** [AGENT_SETUP.md](AGENT_SETUP.md) (Hermes · OpenClaw · Pipedream with upstream doc links).

## Model

The **account** (not the character) picks one **backend** and, when not Buddy, a **direction**. Every connection (URL, token, Pipedream project) is stored **on the account** and edited on **Account → Brain** — Core `.env` stays infra-only.

| `brainBackend` | Default direction | Two-way PTT | One-way PTT | Inbound speak |
|---|---|---|---|---|
| `buddy` (default) | — | Core `VoicePipeline` (persona LLM + thin tools) | — | none |
| `hermes` | `two_way` | **Plugin outbound WS** — Core enqueues `turn`; Hermes YapBuddy plugin replies with `speak` | `yapbuddy.speech` JSON → account webhook URL | account **pair token** |
| `openclaw` | `two_way` | **Plugin outbound WS** (same protocol) | same | account **pair token** |
| `pipedream` | `two_way` | Core LLM + Pipedream MCP tools with the account's Connect project (`externalUserId = accountId`) | same | `POST /api/agents/pipedream/webhook` (account HMAC) |
| `webhook` | `one_way` | POST `yapbuddy.speech`; speaks `{ speak }` if returned | POST `yapbuddy.speech`; local ack only | account webhook secret |

- **Two-way:** the backend answers and the buddy says it in its own voice; that backend may also push speak/caption/face.
- **One-way:** Stick speech → Core STT → JSON out → buddy says a **local** "Sent." / "Couldn't reach your webhook." The response body is never spoken. One-way needs a webhook URL (any backend).
- **Hermes / OpenClaw are plugin-only** for two-way: install [`integrations/hermes-yapbuddy`](../integrations/hermes-yapbuddy/) or [`integrations/openclaw-yapbuddy`](../integrations/openclaw-yapbuddy/); no home URL for Core→agent HTTP. Spec: 2026-11-29-yapbuddy-agent-plugins-design.md.
- Legacy `brainMode=agent` maps to `hermes` + `two_way` (when a pair token exists). Persona keeps a coarse `brainMode: buddy|agent` for old clients plus `brainBackend` / `brainDirection`.

Every backend is always selectable. Saving Hermes/OpenClaw two-way mints `agentPairToken`. A turn with the plugin offline speaks a short “open Hermes/OpenClaw with YapBuddy plugin” line.

## Account settings (per account)

| Field | When | Notes |
|---|---|---|
| `webhookUrl` / `webhookSecret` | one-way (any backend), `webhook` | Secret = outbound Bearer + inbound auth as `webhook` |
| `agentPairToken` | `hermes` / `openclaw` two-way | Auto-minted / rotatable; plugin WS hello + HTTP invoke Bearer |
| `pipedreamClientId` / `pipedreamClientSecret` / `pipedreamProjectId` (required) | `pipedream` two-way | The user's own Pipedream Connect OAuth client + project; also powers **Connect apps** |
| `pipedreamEnvironment` | `pipedream` | `development` (default) \| `production` |
| `pipedreamWebhookSecret` | `pipedream` | HMAC-SHA256 key for `x-pd-signature` on the Pipedream webhook |

Deprecated columns (`hermes_base_url`, `hermes_api_token`, `openclaw_gateway_*`) remain in the DB for migration but are unused for PTT. Secrets are write-only where applicable; pair token is shown on Account so you can paste it into the plugin.

## Core env (infra only)

| Var | Role |
|---|---|
| `OPENAI_API_KEY` | Core LLM — buddy brain and the Pipedream tool loop |
| `WEBHOOK_ALLOW_PRIVATE` | `1` = allow account webhook URLs on loopback/private networks — lab / Compose sidecars only |
| `PIPEDREAM_MCP_URL` | Pipedream remote MCP endpoint (default `https://remote.mcp.pipedream.net/v3`; not a credential) |

`HERMES_*`, `OPENCLAW_*`, `PIPEDREAM_CLIENT_*` / `PIPEDREAM_PROJECT_ID` / `PIPEDREAM_ENVIRONMENT` / `PIPEDREAM_WEBHOOK_SECRET` are **deprecated**. If still set, Core copies them once at boot into accounts that already chose that backend but have an empty connection (self-host migration) and logs `legacy_agent_env_deprecated`. They never configure, route or authenticate anything.

## One-way payload (`yapbuddy.speech`)

```json
{
  "v": 1,
  "type": "yapbuddy.speech",
  "accountId": "acc_…",
  "buddyId": "buddy_…",
  "transcript": "turn off the kitchen lights",
  "language": "en-GB",
  "persona": { "displayName": "Mittens", "speakingLanguage": "en-GB" },
  "profile": { "name": "", "homeCity": "", "likes": "", "dislikes": "", "onboardingStatus": "done" },
  "ts": "2026-11-29T21:00:00.000Z"
}
```

Headers: `Content-Type: application/json`, `User-Agent: YapBuddy-Core`, `X-YapBuddy-Event: speech`, optional `Authorization: Bearer <webhookSecret>`. Timeout ~8 s; redirects are not followed; any 2xx counts as delivered.

**SSRF:** applies to account webhook URLs Core POSTs. http(s) only. Loopback, private (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10), CGNAT, ULA (fc00::/7), multicast and `localhost` / `.local` are refused — literal IPs and every DNS answer — unless `WEBHOOK_ALLOW_PRIVATE=1`. Hermes/OpenClaw plugins dial Core (no Core→agent URL).

## User profile (onboarding)

Core owns first-run name / city / likes (skippable). Agent turns and `yapbuddy.speech` carry a `profile` snapshot; anything can pull the same facts:

| Path | Role |
|---|---|
| `GET /api/agents/profile?accountId=…` | `{ accountId, buddyId, profile: { name, homeCity, likes, dislikes, onboardingStatus } }` |

## HTTP

| Path | Role | Gate |
|---|---|---|
| `POST /api/agents/invoke` | Unified `{ command: speak\|caption\|face, accountId\|email, text?, card?, state? }` | selected backend + two-way |
| `POST /api/agents/hermes/notify` | Legacy alias → invoke `speak` (`card` → caption) | selected backend + two-way |
| `POST /api/agents/openclaw/node/invoke` | Legacy alias → invoke | selected backend + two-way |
| `POST /api/agents/pipedream/webhook` | Pipedream trigger deliveries (same body; `command` defaults to `speak`) | `pipedream` + two-way |
| `GET /api/agents/openclaw/node?accountId=…` | Node capability descriptor | account agent token or admin |
| `GET /api/agents/profile?accountId=…` | Durable user profile | account agent token or admin |
| `WS /ws/agents/plugin` | Hermes/OpenClaw plugin session (hello → turn/speak/caption/status/face; Core may send `cancel` on new PTT) | pair token in `hello` |
| `GET /api/agents/status` | `{ hermes, openclaw, pipedream, webhook, perAccount, pipedreamLlm, … }` — plugin online reflected in account agent GET | open |
| `GET/PATCH /api/account/agent` | Signed-in user: backend, direction, `coreUrl`, `pluginWsUrl`, `agentPairToken`, `pluginOnline`, `pluginInstall`, Pipedream/webhook fields | user session |
| `POST /api/account/agent/test` | Reachability probe for the selected backend (plugin online / webhook POST / Pipedream OAuth / buddy ready) | user session |
| `POST /api/account/pipedream/connect` | Signed-in user: Pipedream Connect Link `{ url }` from the account's own Pipedream project (`409 pipedream_credentials_required` if missing) | user session |

**Auth on invoke:** requests name an account (`accountId`, or `email` of an existing account). The Bearer is compared against **that account's** stored secrets: **pair token** = hermes + openclaw, webhook secret = webhook; a valid `x-pd-signature` HMAC with the account's Pipedream webhook secret = pipedream. There are no global agent tokens. `x-yapbuddy-admin-secret` is break-glass and acts as the account's selected backend (and may create an account from an email). Unknown account or no match → `401`; a provider the account did not select → `403 provider_mismatch`; a one-way account → `403 one_way`. The Pipedream webhook without an account secret accepts only the admin secret.

## Spoken length (Stick vs web)

Agents can return long text. Core **always** runs `deslopSpeech` + `capSpokenReply` (~**160 chars**, few sentences) before TTS on:

- Two-way PTT turns (every backend)
- Inbound invoke `speak`

Core still runs input moderation on every agent turn and output moderation on remote replies (local one-way acks skip it). Backends are asked for `max_speak_sentences: 2`; Core hard-caps regardless.
