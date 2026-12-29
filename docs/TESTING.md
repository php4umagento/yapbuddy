# Testing

| Layer | Tool | Command |
|---|---|---|
| Protocol contracts | Vitest | `pnpm --filter @yapbuddy/protocol test` |
| Core unit/integration | Vitest | `pnpm --filter @yapbuddy/core test` |
| Gateway client e2e (Stick, web, iOS, Android) | Vitest | `DATABASE_URL=… pnpm --filter @yapbuddy/core test src/gateway/client-e2e.test.ts` |
| Multi-device firmware/OTA (ADR 0013) | Vitest | `DATABASE_URL=… pnpm --filter @yapbuddy/core test src/gateway/ota-multidevice-e2e.test.ts src/services/firmware.db.test.ts src/services/firmwareScripts.test.ts` |
| Web unit | Vitest | `pnpm --filter @yapbuddy/web test` |
| Web UI e2e | Playwright | `PLAYWRIGHT_BASE_URL=… pnpm --filter @yapbuddy/web test:e2e` |
| TTFA | tsx | `pnpm measure:ttfa` |
| Firmware | PlatformIO + checklist | `cd firmware && pio run` |

## Gateway client e2e

`apps/core/src/gateway/client-e2e.test.ts` boots Core in-process with **mock voice**, then:

1. **Fake Stick** pairs and sends a v1 hello without an uplink offer. A PCM PTT hold gets framed PCM reply audio, captions, and face states.
2. **Fake web** sends `ask.text` and exercises v1 PTT with PCM and legacy WAV uploads. Each turn gets a single complete WAV.
3. **Fake iOS and Android** use development login to exercise v1 PCM PTT with and without an uplink offer. The test checks that batch STT receives a valid WAV with the original PCM and that the client gets a single WAV reply.

Skipped automatically when `DATABASE_URL` is unset. CI runs Postgres, so Core `*.db.test.ts` and gateway e2e run there. Locally, point at compose Postgres:

```bash
DATABASE_URL=postgres://yapbuddy:yapbuddy@localhost:5432/yapbuddy \
  pnpm --filter @yapbuddy/core test src/gateway/client-e2e.test.ts
```

## Web UI e2e

Playwright smoke (`apps/web/e2e/smoke.spec.ts`) only checks landing/talk **pages** render. It does **not** exercise the Core WebSocket talk path — use the gateway client e2e above for that.

CI (`.github/workflows/ci.yml`) runs on push to `master`/`staging` and on pull requests: `pnpm lint`, `pnpm typecheck`, `pnpm test` (with Postgres so Core `*.db.test.ts` and gateway e2e run), plus firmware compile and host PCM tests.

Local DB tests:

```bash
docker compose -f deploy/compose.yml up -d postgres
DATABASE_URL=postgres://yapbuddy:yapbuddy@localhost:5432/yapbuddy pnpm --filter @yapbuddy/core test
```

Definition of done: docs updated, tests added, UI strings in all chrome locales, works in both `DEPLOY_MODE`s (or documented hosted-only skip).
