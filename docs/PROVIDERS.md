# Third-party providers

## Voice (required for quality)

| Role | Default | Env |
|---|---|---|
| STT | Deepgram Nova-3 | `DEEPGRAM_API_KEY` |
| LLM | OpenAI gpt-5.4-mini | `OPENAI_API_KEY` |
| TTS | ElevenLabs v4 Turbo | `ELEVENLABS_API_KEY` |

Optional: `CARTESIA_API_KEY`, `ANTHROPIC_API_KEY`.

## Tools

| Tool | Provider | Env |
|---|---|---|
| `web_search` | [Serper](https://serper.dev) Google results | `SERPER_API_KEY` |

When `SERPER_API_KEY` is set, Core registers the tool. The voice loop only **exposes** `web_search` when a cheap EN/PL/FR heuristic thinks the ask is factual/live (see `voice/toolGate.ts`); banter, clock/calendar, and bare “today/tomorrow” stay on the fast single-LLM path. Restart Core after adding the key.

## Infra outside Compose

| Need | Provider |
|---|---|
| Auth email (prod) | Resend |
| Errors (optional) | Sentry |
| DNS | Cloudflare recommended |
| VPS | Any Docker host with TLS |

Compose provides: Postgres, Redis, MinIO, Caddy, web, core.
