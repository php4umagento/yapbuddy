# Firmware

PlatformIO + Arduino framework. StickS3 uses M5Unified; Waveshare AMOLED 2.16 uses a board HAL behind the same `M5.*` calls. Project root: `firmware/`. Short flash notes: [`firmware/README.md`](../firmware/README.md). Catalog: `stick-s3` (default) and `amoled-216`.

Speech / TTS downlink regressions: **[SPEECH.md](SPEECH.md)** (run `pio test -e native` + Core speechRegression before OTA).

**0.3.52+:** on-die **thermal** (soft dim / skip shake; hard refuse PTT+OTA) and **captive-portal Wi‑Fi** when offline — see [WIFI_AND_BUTTONS.md](WIFI_AND_BUTTONS.md).

## Day-1 (hardware on desk)

Follow **[DAY1_STICK.md](DAY1_STICK.md)** / **[PROVISIONING.md](PROVISIONING.md)**.

1. `./scripts/prepare-web-flash.sh --no-bump` then `/setup/flash` (Chrome/Edge): install → Improv Wi‑Fi → Send Core URL
2. Stick shows 6-digit code → claim on `/devices` → press button to pair
3. Hold button to talk (Opus 60 ms uplink by default; `-DUPLINK_PCM=1` for raw PCM16 desk debug; WAV/PCM reply down)

Release images from the terminal: `./yapbuddy flash` (macOS and Linux, Python 3.10+). Developer build: `secrets.local.ini` + `scripts/flash-stick.sh`.

## Debug (Stick + Core)

### Stick (USB serial)

Verbose PTT logs are **USB / charging only** (battery stays quiet).

```bash
./scripts/flash-stick.sh --monitor
# or: .venv-pio/bin/pio device monitor -b 115200
```

| Log | Meaning |
|---|---|
| `[boot] YapBuddy … usb_dbg=on` | Firmware up; USB debug enabled |
| `[t] ui_listen / ptt_start_sent / mic_up +Nms` | Press → listen paint → WS `ptt.start` → mic ready |
| `[t] mic_down / audio_sent / ptt_end_sent +Nms` | Release → flush last PCM (the rest streams during the hold) → `ptt.end` |
| `[audio] mic_armed` | Speaker→mic handoff (~20 ms settle each side + discard chunks; `spike_extra` if peak>25000) |
| `[ptt] end samples=… audio=…` | Samples recorded and whether all were sent (level: Core `ptt_end.peak`) |
| `[ptt]` / `[ws]` | PTT lifecycle / truncated WS text |

**Peak guide (Core `ptt_end.peak`):**

| Peak | Likely cause |
|---|---|
| `< 80` | Dead / muted mic after speaker — check handoff |
| `~500–12000` | Normal speech |
| `> 25000` (~32767) | I2S settle garbage / hard clip — STT often empty |

Boot “Hello” WAV only plays in `setup()`. If PTT plays Hello again, the Stick **rebooted** (brownout or `Mic`/`Speaker.end()` while already off).

**Offline:** if Core is unreachable the screen shows `Lost connection` (`No WiFi` / `Connecting...` at boot) and the talk button does not record. After a Wi‑Fi drop (or failed boot join), firmware retries saved SSIDs every ~15s — reboot is not required.

### Core (compose logs)

```bash
docker compose -f deploy/compose.yml logs -f core
```

Filter turns:

```bash
docker compose -f deploy/compose.yml logs --tail=200 core \
  | grep -E 'ptt_end|turn_complete|tool_gate'
```

| Field | Meaning |
|---|---|
| `ptt_end.peak` / `audioBytes` | Same peak guide as Stick; ~16 KB ≈ 0.5 s @ 16 kHz mono |
| `tool_gate.transcript` | STT text (empty → buddy answers as silence) |
| `turn_complete.metrics.sttMs` | Deepgram / STT wall time |
| `turn_complete.metrics.llmMs` | LLM wall time |
| `turn_complete.metrics.ttsMs` | ElevenLabs synth (usually largest) |
| `turn_complete.ttfaMs` | ≈ `sttMs + llmMs + ttsMs` (first audio ready to send) |
| `turn_complete.audioDurMs` | Spoken reply length (playback after TTFA) |

Slow answer with a correct transcript → look at `ttsMs` / `llmMs`, not the Stick. Empty transcript with high peak → mic garbage; with low peak → dead mic.

**Admin UI:** open `/admin` as an `ADMIN_EMAILS` admin (or break-glass `ADMIN_API_SECRET`) → **Recent turns** shows the last 10 in-memory turns as STT/LLM/TTS stacked bars (`GET /api/admin/turns`). Cleared on Core restart.

Latency budget / providers: [VOICE.md](VOICE.md).

### Performance notes (Stick)

- Max hold **5s** PCM buffer (~160 KB).
- During PTT capture the loop **skips UI paints** (mic + WS only).
- **Listen** = face still + 2-frame teal bar waveform chip (strip-only paints during PTT; no JPEG decode).
- **Think / sleep** = text only (no JPG).
- **Talk** = idle↔talk mouth flap (~200 ms); **idle** = occasional blink; **sleep/offline** = sleepy; **happy** / **sad** = dedicated JPEG poses from `gen_face_assets.py` (+ `!` / `…` chips).
- Mic stays armed after capture until TTS needs the speaker bus; re-armed when playback ends.
- Speaker volume capped (~60% battery / ~70% USB) so boom doesn't rail the mic; Wi‑Fi TX capped at 11 dBm to reduce 250 mAh brownouts on associate.
- OTA sets an upgrading lock: mic/speaker powered down, PTT ignored, binary TTS dropped until reboot.
- Caption/status can update without re-decoding the face.
- Screen chrome `uiText(en, pl, fr, es)` follows NVS `lang`: starting language from USB `YBLANG` / `STICK_LANG` until pair, then the buddy's `speakingLanguage` ([PROVISIONING.md](PROVISIONING.md#starting-stick-language)). Latin font has no `¿` `¡`.
- Caption fonts: Latin Extended (en/pl/fr/es) + LVGL Devanagari (`font_deva12.h`, hi). JA/ZH speaking tracks retired; Stick no longer ships efont JA/CN (~500 KiB).

## Build

```bash
cd firmware
pio run -e m5stick-s3
pio run -e m5stick-s3 -t upload
# Each env maps to a device model in firmware/products.json (see ADR 0013);
# pio_version.py writes include/fw_identity.h (AIBUDDY_DEVICE_MODEL + version),
# sent on session.hello / firmware.check — not via global -D (keeps CI object cache warm).
```

Recommended: `./scripts/flash-stick.sh` from repo root (injects Wi-Fi + Core from `secrets.local.ini`).

## Features (current day-1)

- Push-to-talk (front button hold) — raw PCM16 mono 16 kHz up, WAV reply down
- Stick face packs: **cat / dog / fox / panda / caveman** (idle/talk/blink/sleepy/happy/sad)
- Captions from `caption.line` (Stick paces from play start)
- Status bar with battery / link
- Panel sleep after idle (Wi-Fi + WS stay up; IMU / button wake — **not** deep-sleep reboot)
- Improv Wi-Fi + web flasher — **after** talk works (day-1 uses build-flag Wi-Fi). Compare: [WIFI_AND_BUTTONS.md](WIFI_AND_BUTTONS.md)
- `firmware.check` / OTA dual slot — after talk works

Web talk UI mirrors the Stick: device bezel, blue hold button, caption panel, preset asks.

## Partitions

Dual OTA slots on 8 MB flash — see `firmware/partitions.csv`.

## Sleep

Idle timers (USB vs battery): sleepy face → panel off (`Display.sleep`) with Wi-Fi/WS still up → on battery, ~60 s later Wi-Fi fully off (`WIFI_OFF`) to cut panel-off radio drain → deep sleep after ~3 min idle (or face-down). USB never kills radio or deep-sleeps. Button or BMI270 pick-up wakes the panel and re-joins Wi-Fi/WS if they were killed (PTT on the same press).

## Face assets

Stick faces are **compiled-in JPEGs**, not downloaded at runtime.

| Step | Where |
|---|---|
| Source stills | `apps/web/public/characters/*-{idle,talk}.webp` |
| Regenerate headers | `python3 firmware/tools/gen_face_assets.py` → `firmware/src/faces/face_*.h` |
| Wire animal ids | `firmware/src/faces/faces.h` (`faceJpg`) |
| Ship | build + flash / OTA |

Details: [PERSONA.md](PERSONA.md)#face-media--stick.

## Checklist

Manual hardware QA: FIRMWARE_CHECKLIST.md.
