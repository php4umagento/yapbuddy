# Clients

## Model

```
Account → Buddy → Clients[] → Sessions[]
```

| `clients.kind` | Auth |
|---|---|
| `stick` | Device token |
| `web` | User session |
| `ios` / `android` | User session + push token |

## Core responsibilities

| Concern | Behavior |
|---|---|
| Registry | List / rename / revoke via `/api/clients` |
| Presence | WS + heartbeat 30s awake / 120s while display asleep; offline after ~2–3 missed beats |
| Persona | Fan-out `persona.updated` |
| Approvals | Prefer Stick button; else web/ios |
| Proactive | Daily briefs (weather/news/check-in) + **15 min idle follow-up nudge** after a Stick reply if quiet; offline brief → `pending_proactive` → flush on welcome; Account `proactivePerDay: 0` disables both |
| Stick push | Devices **Find / joke / hi** → `POST /api/clients/:id/nudge` (unbilled TTS). `kind: custom` + `text` for jobs. Agents: Hermes `POST /api/agents/hermes/notify`, OpenClaw node `speak` — same live-session play path |
| Daily briefs | 30‑min tick → weather (`homeCity`) / Serper news / check-in; quiet hours + `proactivePerDay`; queue if Stick offline |
| OTA | Offers and `pending_ota` flags |

## UI (app shell)

- `/talk` — voice
- `/devices` — list / pair Stick
- `/account` — session + hosted usage
- Ops: `/admin`, `/setup/flash` (separate shell)
