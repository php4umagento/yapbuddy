# Architecture

One **Buddy Core** serves thin clients (Stick, web, later mobile). Same Docker images for local, customer self-host, and hosted SaaS.

```
Browser / Stick
      │
   Caddy (TLS)
      ├─ /        → web (Next.js)
      ├─ /ws      → core (Hono + WebSocket)
      └─ /files   → minio
           │
     core ─┼─ postgres
           ├─ redis (BullMQ)
           └─ voice adapters → Deepgram / OpenAI / ElevenLabs
```

## Deploy modes

| | Local / self-host | Hosted SaaS |
|---|---|---|
| Packaging | `compose.yml` + overlay | Same |
| `DEPLOY_MODE` | `selfhosted` | `hosted` |
| Keys | Customer BYOK | Operator keys |
| Billing | Off | Stripe |

`DEPLOY_MODE` flips product behavior only — never a second packaging path.

## Components

| App / package | Role |
|---|---|
| `apps/core` | Gateway, voice pipeline, persona, clients, plugins, jobs |
| `apps/web` | Talk UI, flasher, devices, setup, account |
| `firmware/` | M5StickS3 client |
| `packages/protocol` | Zod message schemas |
| `packages/config` | Env allowlist |
| `packages/i18n` | en / pl strings |
| `packages/plugin-sdk` | Plugin interfaces |

See also: [DOCKER.md](DOCKER.md), [PROTOCOL.md](PROTOCOL.md), [CLIENTS.md](CLIENTS.md).
