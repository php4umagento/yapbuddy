# Wire protocol

- Transport: **WebSocket** (`ws://` local, `wss://` prod) at `/ws`
- Framing: JSON text control messages + binary audio frames
- Version: `protocolVersion: 1` on `session.hello`
- Stick sends its device token in `session.hello.authToken`. Web uses a Better Auth session cookie on the WebSocket upgrade from an allowed app origin. The `ios` and `android` kinds are recognized. Native bearer sign-in is pending.

Schemas live in `packages/protocol` (Zod). This doc is generated/kept in sync — do not invent fields in firmware without updating the package.

## Message types

| Direction | Type | Purpose |
|---|---|---|
| C→S | `session.hello` | clientId, kind, protocolVersion, locale, versions; optional `audioUplink` offer (`formats`, `sampleRate`, `frameDurationMs`) |
| S→C | `session.welcome` | buddy snapshot, capabilities (`ota`, `plugins`, `billingRequired`, optional selected `audioUplink`), optional `usage` (hosted) |
| S→C | `usage.updated` | hosted turn pools after a turn / block |
| C→S | `audio.up` (binary) | During PTT: PCM16 LE mono 16 kHz by default, or one Opus packet per frame (60 ms / 960 samples) when `capabilities.audioUplink` is `opus`. Feeds live STT when Deepgram is configured. Core also accepts legacy WAV uploads for batch STT. |
| C→S | `ptt.start` / `ptt.end` | push-to-talk edges |
| C→S | `ask.text` | preset / typed question (no STT) |
| S→C | `transcript.partial` / `transcript.final` | captions |
| S→C | `audio.down` (binary) | Reply audio (web, iOS, Android: one complete WAV per audio message; Stick WAV replies: chunked) |
| S→C | `audio.stream` | Stick: following binary frames are PCM16 LE mono @ 16 kHz |
| S→C | `audio.stream.end` | Stick: end PCM stream (`durationMs` optional) |
| S→C | `face.state` | animation enum |
| S→C | `caption.line` | scrolling line |
| C→S | `persona.get` / `persona.set` | setup |
| S→C | `persona.updated` | fan-out |
| S→C | `time.sync` | Stick wall clock: UTC `unixSec` + buddy-tz `offsetMin` (quietHours.tz) |
| S→C | `approval.request` | plugin confirm |
| C→S | `approval.respond` | accept/deny |
| S→C | `proactive.offer` | unsolicited line |
| C→S | `pair.start` / `pair.confirm` | Stick pairing |
| S→C | `pair.success` (legacy: `pair.challenge`) | pairing result — Core completes on `pair.start` |
| C→S | `firmware.check` | OTA check |
| S→C | `firmware.offer` | version + signed URL (buddy speaks “updating” first when available) |
| C→S | `firmware.progress` / `firmware.result` | OTA status (`ok` → success line on next welcome) |
| C→S | `client.heartbeat` | presence |
| C→S | `client.motion` | Stick IMU gesture (`kind: shake`) → unbilled reactive speech |
| S→C | `client.revoke` | force re-pair |
| S→C | `error` | coded errors (`billing_required`, `quota_exhausted`, `quota_daily`, …) |

## Compatibility

- A v1 client can keep sending its existing messages with the same required fields and values. New fields should be optional and preserve the current behavior when omitted. Core ignores and logs unknown client message types.
- Negotiate changes to wire behavior in `session.hello` and `session.welcome.capabilities`. For example, omitting the uplink offer selects PCM16. Keep the existing downlink framing for clients that omit a new capability.
- Keep existing HTTP routes, required request fields, and response field meanings stable. Add optional fields for extensions and new routes for incompatible contracts.
- When a change requires an incompatible WebSocket contract, introduce a new version alongside v1 so released clients can keep connecting.

Regenerate firmware excerpts: `pnpm gen:protocol-docs`.
