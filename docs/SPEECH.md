# Speech regression guardrails

Speech (Stick TTS downlink + uplink) is a product-critical path. Recent desk bugs (WS disconnect mid-reply, chopped/garbled tails) came from changing playback under load without automated checks.

## What must not break

| Invariant | Failure mode |
|---|---|
| WS BIN handler stays non-blocking | Heartbeat miss → “Connection lost” mid-TTS |
| PCM queue holds ≥ ~10 s backlog (Core streams faster than realtime) | Tail of reply never plays |
| PCM bytes from Core reach the speaker losslessly (aside from hard OOM) | Garbled / missing words |
| Stick spoken char budget keeps whole trailing sentences | Last sentence deleted before TTS |
| `audioPlaying()` true while DMA **or** PCM queue has data | Mic re-arm cuts the sentence tail |
| TTS text expanders only rewrite real units | Normal sentences sound wrong |
| Stick WS frames ≤ 4 KiB | ESP32 disconnect 1009 |
| Mid-reply failure ends PCM mode (`audio.stream.end` / Stick clears on `error` / WS down) | Next reply played as garbage PCM |
| Every Stick speak path (PTT, Devices nudge, battery/shake/check-in, onboarding, agent speak) uses `audio.stream` → PCM → `audio.stream.end` via `playWavOnSession`; never `sendBinary` a WAV to a Stick | Captions show, speaker silent |
| Stick clips shorter than ~0.25 s are never sent as their own stream (firmware waits to prime, next `audio.stream` wipes the queue) — prepend them to the spoken clip | Chime never heard |

## Automated tests (run before OTA)

```bash
# Measured short/long PCM survival + text-cap facts + pipeline byte accounting
pnpm --filter @yapbuddy/core exec vitest run \
  src/voice/pcmPath.sim.test.ts \
  src/voice/pcmStream.pipeline.test.ts \
  src/voice/speechRegression.test.ts \
  src/voice/speakUnits.test.ts \
  src/voice/toolGate.test.ts \
  src/gateway/sessions.test.ts \
  src/services/stickPush.test.ts \
  src/agents/speakToAccount.test.ts

# Stick downlink contract over a real WS (needs DATABASE_URL, e.g. from deploy/.env):
# PTT, Devices nudge and battery alert must each arrive as audio.stream + non-RIFF PCM.
DATABASE_URL=… pnpm --filter @yapbuddy/core exec vitest run src/gateway/client-e2e.test.ts

# Stick PCM ring + busy-while-queued (no hardware)
cd firmware && .venv-pio/bin/pio test -e native
```

`pcmPath.sim.test.ts` measured table (Core burst ≈ duration/4, Stick plays realtime):

| duration | 96 KiB queue | 384 KiB queue |
|---|---|---|
| 0.5 s | complete | complete |
| 3 s | complete | complete |
| 8 s | **drops ~37%** (93826 B) | complete |
| 12 s | **drops ~49%** | complete |

Also: `pcmStream.pipeline.test.ts` checks pipeline `onPcmChunk` byte-equality for 0.5 s / 3 s / 8 s mock TTS.

Optional wider Core check: `pnpm --filter @yapbuddy/core test`

## Manual desk smoke (after OTA)

1. Hold PTT, ask for a **long** reply (news / distance).
2. Confirm: no “Connection lost”, **last words clear**, face returns to idle only after audio ends.
3. Immediate second PTT still records (mic re-arm after queue empty).

## Rule for agents / PRs

If you touch `firmware/src/audio.cpp`, `main.cpp` PCM stream path, `apps/core/src/voice/*`, `sessions.sendBinaryPcm`, or add a new place that speaks on a Stick — run the automated block above **before** push-ota. New Stick speak paths go through `playWavOnSession` and get a `client-e2e` case using `expectStickPcmReply`. Do not ship Stick audio changes that only “sound fine” on a short filler line.
