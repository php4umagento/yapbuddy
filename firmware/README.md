# Device firmware (M5StickS3 K150 + Waveshare AMOLED 2.16)

PlatformIO project. **Day-1 runbook:** [docs/DAY1_STICK.md](../docs/DAY1_STICK.md).

## Prerequisites

- PlatformIO. `.venv-pio` (repo root) is gitignored and machine/OS-specific — create it fresh on each machine, don't copy it over:
  ```bash
  python3 -m venv .venv-pio && .venv-pio/bin/pip install platformio
  ```
  (or use a system `pio`)
- Stick on USB-C (data cable). **Linux:** your user needs the `dialout` group (`sudo usermod -aG dialout "$USER"`, then re-login) or uploads/monitor fail with `Permission denied` on `/dev/ttyUSB0`/`/dev/ttyACM0`.
- Core reachable on LAN (`CORE_HOST` = this machine's LAN IP, not localhost — `ipconfig getifaddr en0` on macOS, `ip route get 1.1.1.1` on Linux)
- `secrets.local.ini` is gitignored too — copy it fresh from `secrets.local.ini.example` per checkout (see [Flash (CLI)](#flash-cli--optional) below)

## Version

Single source: [`VERSION`](VERSION) (injected at build via `scripts/pio_version.py`).  
`../scripts/prepare-web-flash.sh` **patch-bumps** by default so each web build is identifiable on `/devices` (`firmwareVersion`).

## Flash (recommended — web)

```bash
../scripts/prepare-web-flash.sh          # bump patch once + build every board
../scripts/prepare-web-flash.sh --no-bump
DEVICE_MODEL=amoled-216 ../scripts/prepare-web-flash.sh --no-bump   # one board
# open /setup/flash in Chrome/Edge → install → Improv Wi‑Fi → Send Core URL
```

See [docs/PROVISIONING.md](../docs/PROVISIONING.md).

## Flash (CLI — release images)

```bash
../yapbuddy flash            # asks which board; flash --help for options
```

Keeps saved Wi-Fi and pairing unless you choose to erase. Set your server from the device's setup hotspot; self-host images have no default, images built from the hosted source use `yapbuddy.com`.

## Flash (CLI — developer build)

```bash
cp secrets.local.ini.example secrets.local.ini
# edit Wi-Fi + core host
../scripts/flash-stick.sh --monitor
```

Debug (USB `[t]` / peak + Core `ptt_end` / `turn_complete`): [docs/FIRMWARE.md](../docs/FIRMWARE.md)#debug-stick--core.

## Build only

```bash
# from repo root
.venv-pio/bin/pio run -e m5stick-s3 -d firmware
DEVICE_MODEL=amoled-216 ../scripts/flash-stick.sh
```

Custom board: [boards/m5stack-sticks3.json](boards/m5stack-sticks3.json) (PIO has no stock StickS3 board).

## Pair (Stick → web)

1. Stick shows **Code: NNNNNN**
2. Web `/devices` → claim that code
3. Press Stick button once → `pair.start` / `pair.confirm` → token in NVS
4. Hold button to talk (PCM16 WAV up, WAV reply down)

## Layout

| Path | Role |
|---|---|
| `include/fw_config.h` | Sample rate, Opus uplink, defaults |
| `src/ui.cpp` | Face + captions |
| `src/faces/` | Compiled idle/talk JPEGs (`faces.h`); cat/dog/fox/panda/caveman |
| `tools/gen_face_assets.py` | Webp → `face_*.h` |
| `src/net.cpp` | Wi-Fi + WebSocket |
| `src/audio.cpp` | PCM capture → WAV up; WAV play down |
| `src/main.cpp` | Pair + PTT loop |
| `secrets.local.ini` | Local Wi-Fi/Core (gitignored) |

New catalog animals without face headers still talk with the right voice; Stick **draws cat** until stills are generated and flashed — [docs/PERSONA.md](../docs/PERSONA.md)#face-media--stick.

Improv / web flasher / OTA after talk works. See [docs/FIRMWARE.md](../docs/FIRMWARE.md). Wi‑Fi OTA ships every board in `products.json` (one shared `VERSION`); a new board needs one USB flash first.
