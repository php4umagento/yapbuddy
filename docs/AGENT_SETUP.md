# Agent backends setup (Hermes · OpenClaw · Pipedream)

Step-by-step: install each platform, wire it to YapBuddy, and configure **Account → Brain**.

Companion refs: product contract [AGENTS.md](AGENTS.md) · happy path [AGENT_STACK.md](AGENT_STACK.md) · decision ADR 0012.

Official upstream docs (follow these when versions drift):

| Platform | Docs |
|---|---|
| **Hermes Agent** (Nous Research) | [Install](https://hermes-agent.nousresearch.com/docs/getting-started/installation) · [Quickstart](https://hermes-agent.nousresearch.com/docs/getting-started/quickstart) · [Platform plugins](https://hermes-agent.nousresearch.com/docs/developer-guide/adding-platform-adapters) · YapBuddy plugin: [`integrations/hermes-yapbuddy`](../integrations/hermes-yapbuddy/) |
| **OpenClaw** | [Home](https://docs.openclaw.ai/) · [Install](https://docs.openclaw.ai/install/) · [Channel plugins](https://docs.openclaw.ai/plugins/sdk-channel-plugins) · YapBuddy plugin: [`integrations/openclaw-yapbuddy`](../integrations/openclaw-yapbuddy/) |
| **Pipedream Connect** | [Connect quickstart](https://pipedream.com/docs/connect/quickstart) · [Managed auth](https://pipedream.com/docs/connect/managed-auth/quickstart) · [OAuth / API auth](https://pipedream.com/docs/connect/api-reference/authentication) · [MCP for developers](https://pipedream.com/docs/connect/mcp/developers) · [Webhooks](https://pipedream.com/docs/connect/webhooks) |

---

## 0. How YapBuddy fits in (read once)

```
Stick / web mic
    → YapBuddy Core (STT)
        → Hermes/OpenClaw plugin (outbound WS)  OR  Pipedream / webhook
            → text reply (two-way)
        ← Core TTS + buddy voice + face/captions
```

| Rule | Detail |
|---|---|
| **Where you configure** | Signed-in web app → **Account → Brain** |
| **Who owns credentials** | **Your account** (not Core `.env`) |
| **One backend at a time** | Buddy · Hermes · OpenClaw · Pipedream · Webhook |
| **Direction** | **Two-way** = ask → answer spoken. **One-way** = speech → JSON out; buddy only says “Sent.” |
| **Hermes / OpenClaw** | **Plugin-only** — install our plugin; it dials Core (like Telegram). No paste-home-URL. |
| **Core `.env`** | Infra only (`OPENAI_API_KEY`, DB, Stripe, …). `WEBHOOK_ALLOW_PRIVATE=1` only for private **webhook** URLs ([DOCKER.md](DOCKER.md)) |
| **See UI after code change** | Rebuild `core` + `web` images ([DOCKER.md](DOCKER.md)) |

### YapBuddy ↔ plugin contract (Hermes & OpenClaw)

Plugins open `WS {CORE_URL}/ws/agents/plugin`, send `hello` with pair token, then:

| Frame | Who | Purpose |
|---|---|---|
| `turn` | Core → plugin | PTT transcript + `turnId` |
| `speak` | plugin → Core | Agent reply (`turnId` completes the PTT turn) |
| `speak` without `turnId` | plugin → Core | Proactive line (doorbell, cron, …) |

Full frame schema: plugin design spec.

**Inbound HTTP** (optional; WS `speak` is enough) — Account **two-way** + selected backend:

```bash
curl -sS -X POST "$CORE_URL/api/agents/invoke" \
  -H "Authorization: Bearer $YAPBUDDY_PAIR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "command": "speak",
    "accountId": "acc_…",
    "text": "Front door opened."
  }'
```

Also: `caption`, `face`. Legacy aliases: `/api/agents/hermes/notify`, `/api/agents/openclaw/node/invoke`. Auth = **pair token** (Hermes/OpenClaw), webhook secret, or Pipedream HMAC. Details: [AGENTS.md](AGENTS.md).

---

## 1. Account → Brain (every backend)

### Where

1. Start YapBuddy ([DOCKER.md](DOCKER.md) / [SELF_HOSTING.md](SELF_HOSTING.md)).
2. Open the web app → sign in.
3. Go to **Account**.
4. Find the **Brain** card.

### What to fill

1. **Backend** — Buddy | Hermes | OpenClaw | Pipedream | Webhook.
2. **Direction** — Two-way or One-way (hidden for Buddy).
3. **Connection fields** for that backend (sections below).
4. Click **Save**.
5. Click **Test** to verify reachability without a PTT turn (plugin online, webhook POST, or Pipedream OAuth).

Secrets are write-only (UI shows “saved”, never echoes values). Leave a secret blank to keep the previous value.

### Smoke test (two-way)

1. Pair Stick or open web voice.
2. Hold PTT: “What time is it?” / a tool question your backend can answer.
3. Buddy should speak a short reply. If you hear “add it on your Account page” or “plugin isn’t connected”, check pair token, plugin process, and Account **Plugin connected** status.

---

## 2. Hermes Agent (YapBuddy plugin)

Upstream: [Hermes Agent docs](https://hermes-agent.nousresearch.com/docs/getting-started/installation) · [Platform plugins](https://hermes-agent.nousresearch.com/docs/developer-guide/adding-platform-adapters).

YapBuddy does **not** call Hermes over HTTP. You install our platform plugin; Hermes dials Core outbound.

### 2.1 Install Hermes

**CLI (Linux / macOS / WSL2)** — from [Install](https://hermes-agent.nousresearch.com/docs/getting-started/installation):

```bash
curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash
source ~/.bashrc   # or ~/.zshrc
```

**Windows (native PowerShell):**

```powershell
iex (irm https://hermes-agent.nousresearch.com/install.ps1)
```

Choose a model (`hermes model` / `hermes setup --portal`) and tools (`hermes tools`) per [Quickstart](https://hermes-agent.nousresearch.com/docs/getting-started/quickstart).

### 2.2 Install the YapBuddy plugin

```bash
mkdir -p ~/.hermes/plugins
cp -R /path/to/yapbuddy/integrations/hermes-yapbuddy ~/.hermes/plugins/yapbuddy
pip install websockets   # Hermes env
```

See [`integrations/hermes-yapbuddy/README.md`](../integrations/hermes-yapbuddy/README.md).

### 2.3 Account → Brain (Hermes)

| Field | Value |
|---|---|
| Backend | **Hermes** |
| Direction | **Two-way** |
| Core URL / Plugin WS / Account ID / Pair token | Shown after **Save** (token auto-minted) |

Copy env from the install steps on the Brain card:

```bash
export YAPBUDDY_CORE_URL="https://your-core.example"
export YAPBUDDY_ACCOUNT_ID="acc_…"
export YAPBUDDY_PAIR_TOKEN="ybp_…"
hermes gateway   # enable yapbuddy platform
```

Brain should show **Plugin connected**. Rotate the pair token anytime from the same card.

### 2.4 Inbound (Hermes → Stick)

Prefer plugin `speak` frames. Optional HTTP:

```bash
curl -sS -X POST "$CORE_URL/api/agents/invoke" \
  -H "Authorization: Bearer $YAPBUDDY_PAIR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"command":"speak","accountId":"YOUR_ACCOUNT_ID","text":"Laundry is done."}'
```

---

## 3. OpenClaw (YapBuddy channel plugin)

Upstream: [Getting started](https://docs.openclaw.ai/docs/getting-started) · [Install](https://docs.openclaw.ai/install/) · [Channel plugins](https://docs.openclaw.ai/plugins/sdk-channel-plugins).

Same outbound-WS model as Hermes — no gateway URL on Account, no `/v1/runs` shim.

### 3.1 Install OpenClaw + Gateway

**macOS / Linux / WSL2:**

```bash
curl -fsSL https://openclaw.ai/install.sh | bash
```

**Windows (PowerShell):**

```powershell
iwr -useb https://openclaw.ai/install.ps1 | iex
```

```bash
openclaw gateway install
openclaw gateway start
openclaw gateway status
```

Config: `~/.openclaw/openclaw.json` ([docs](https://docs.openclaw.ai/)).

### 3.2 Install the YapBuddy plugin

```bash
openclaw plugins install /path/to/yapbuddy/integrations/openclaw-yapbuddy
# or: openclaw plugins install @yapbuddy/openclaw-yapbuddy   # when published
```

See [`integrations/openclaw-yapbuddy/README.md`](../integrations/openclaw-yapbuddy/README.md).

### 3.3 Account → Brain (OpenClaw)

| Field | Value |
|---|---|
| Backend | **OpenClaw** |
| Direction | **Two-way** |
| Core URL / Account ID / Pair token | Shown after **Save** |

Wire channel config:

```json5
{
  channels: {
    yapbuddy: {
      enabled: true,
      coreUrl: "https://your-core.example",
      accountId: "acc_…",
      pairToken: "ybp_…"
    }
  }
}
```

```bash
openclaw gateway restart
```

### 3.4 Inbound speak

Plugin outbound `speak` (or HTTP with the pair token as in §0).

---

## 4. Pipedream

Upstream: [Connect quickstart](https://pipedream.com/docs/connect/quickstart) · [Managed auth](https://pipedream.com/docs/connect/managed-auth/quickstart) · [MCP](https://pipedream.com/docs/connect/mcp/developers) · [Webhooks](https://pipedream.com/docs/connect/webhooks).

YapBuddy two-way Pipedream = **Core LLM** (`OPENAI_API_KEY` on Core) + **Pipedream remote MCP** (`https://remote.mcp.pipedream.net/v3`) using **your** Connect project. `external_user_id` = your YapBuddy `accountId`.

### 4.1 Create a Pipedream project

1. Sign in at [pipedream.com](https://pipedream.com/).
2. Open or create a project: [pipedream.com/projects](https://pipedream.com/projects).
3. **Settings** → copy **Project ID** (`proj_…`).

([Managed auth quickstart](https://pipedream.com/docs/connect/managed-auth/quickstart) step 2.)

### 4.2 Create an OAuth client

From [API authentication](https://pipedream.com/docs/connect/api-reference/authentication):

1. Open workspace [API settings](https://pipedream.com/settings/api) (OAuth clients).
2. **New OAuth Client** → create a **client secret** client.
3. Copy **Client ID** and **Client secret** immediately (secret is shown once).

These authenticate **your server** (YapBuddy Core, using credentials stored on your account) via client_credentials; tokens expire in ~1 hour (Core caches them).

### 4.3 Account → Brain (Pipedream)

| Field | Value |
|---|---|
| Backend | **Pipedream** |
| Direction | **Two-way** |
| Client ID | from §4.2 |
| Client secret | from §4.2 |
| Project ID | `proj_…` from §4.1 |
| Environment | `development` while testing, then `production` ([environments](https://pipedream.com/docs/connect/mcp/developers)) |
| Pipedream webhook secret | Signing key from §4.5 (optional until you want inbound triggers) |

Save. Core must have `OPENAI_API_KEY` (infra `.env`) or the tool loop cannot run (`pipedreamLlm` on `/api/agents/status`).

### 4.4 Connect apps (Slack, Gmail, …)

1. On Account → Brain (Pipedream selected), click **Connect apps**.
2. YapBuddy calls `POST /api/account/pipedream/connect`, which creates a Connect token for `external_user_id = your accountId` and opens the [Connect Link](https://pipedream.com/docs/connect/managed-auth/quickstart) URL.
3. Authorize the apps you need in the Pipedream-hosted flow.

If a tool needs an app you have not connected, the buddy speaks a short “connect it on your Account page” line (no raw URL on Stick). Official MCP behavior: missing auth can return a Connect Link in the tool result ([MCP developers](https://pipedream.com/docs/connect/mcp/developers)).

Optional CLI bootstrap of a Connect project: `pd init connect` ([Connect quickstart](https://pipedream.com/docs/connect/quickstart)).

### 4.5 Inbound: Pipedream → Stick (triggers)

So workflows can make the Stick speak:

1. In the Pipedream project, set a **trigger webhook URL** to your Core:

   `https://YOUR_CORE_PUBLIC_URL/api/agents/pipedream/webhook`

   Project-level or per-trigger — see [Connect webhooks](https://pipedream.com/docs/connect/webhooks).

2. Copy the **signing key** Pipedream shows **once** → paste into Account → **Pipedream webhook secret**.

3. Ensure Account is **Pipedream + two-way**.

4. Workflow / trigger body should map to invoke, e.g.:

```json
{
  "command": "speak",
  "accountId": "YOUR_ACCOUNT_ID",
  "text": "New GitHub issue opened.",
  "eventId": "workflow-event-id",
  "issuedAt": 1796140800000
}
```

Sign the complete JSON body with HMAC-SHA256 using the account's webhook secret and put the hex digest in `x-pd-signature`. Replace the example `issuedAt` with the current Unix time in milliseconds and use a stable `eventId` across retries. Core accepts deliveries for five minutes and records the event ID before dispatch. Duplicate deliveries receive a successful acknowledgment and skip dispatch. Use a workflow action that can construct and sign this payload if the built-in trigger cannot add the two fields. The admin break-glass path remains available.

### 4.6 Two-way PTT smoke test

1. Connect at least one app (§4.4).
2. Stick PTT: ask something that needs that app (“What’s on my calendar today?” only if Calendar is connected and tools allow it).
3. Expect filler while MCP + tools run (≤3 tool rounds), then a short spoken answer.

---

## 5. Webhook (DIY one-way)

No third-party agent required.

1. Account → Brain → **Webhook**, direction **One-way** (default).
2. Paste an HTTPS URL (n8n / Make / Zapier / your server). Optional shared secret (Bearer on outbound).
3. Save. Speak into Stick → Core STT → POST `yapbuddy.speech` JSON ([AGENTS.md](AGENTS.md)).
4. Buddy says **Sent.** Response body is **not** spoken.

For **two-way webhook**, same URL must return `{ "speak": "…" }` on the POST; Core will speak it.

---

## 6. Troubleshooting

| Symptom | Check |
|---|---|
| Brain card missing | Signed in? Persona/buddy created? Rebuild **web** after UI changes |
| “Add it on your Account page” | Required creds missing (Pipedream / webhook URL) |
| Plugin offline / “isn’t connected” | Pair token + Core URL in plugin env/config; gateway running; firewall allows outbound WSS to Core |
| PTT timeout | Plugin online but agent slow (>~45s); check Hermes/OpenClaw logs |
| Private webhook URL blocked | Set Core `WEBHOOK_ALLOW_PRIVATE=1` for lab/Compose ([AGENTS.md](AGENTS.md) SSRF) |
| `403 provider_mismatch` | Inbound token’s backend ≠ Account selection |
| `403 one_way` | Account is one-way; switch to two-way for push speak |
| `401` on invoke | Wrong/missing pair token or webhook/Pipedream secret; accountId/email must exist |
| Pipedream `409 pipedream_credentials_required` | Save client id/secret/project before Connect apps |
| Pipedream silent / empty | `OPENAI_API_KEY` on Core; apps connected; MCP reachability |
| UI looks old | hard refresh; rebuild only if lockfile/Dockerfile changed ([DOCKER.md](DOCKER.md)) |

---

## 7. Security checklist

- Prefer public HTTPS Core URL so home plugins can dial out; treat **pair tokens** like passwords (rotate from Account).
- Pipedream client secret / webhook secrets are Account write-only (encrypt-at-rest is a follow-up).
- Pipedream OAuth client is workspace-scoped; store it on the account that should own those Connect apps.
- Only the selected **two-way** backend may push speak to your Stick.

---

## 8. Quick reference — Account fields

| Backend | Required for two-way | Optional |
|---|---|---|
| Hermes | Pair token (auto) + YapBuddy plugin | — |
| OpenClaw | Pair token (auto) + YapBuddy plugin | — |
| Pipedream | Client ID, client secret, project ID | Environment, webhook signing secret |
| Webhook | Webhook URL (also required for any one-way) | Webhook secret |

Core infra (`.env`): `OPENAI_API_KEY` (buddy + Pipedream LLM), `WEBHOOK_ALLOW_PRIVATE` (lab webhooks), optional `PIPEDREAM_MCP_URL` override.
