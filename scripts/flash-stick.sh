#!/usr/bin/env bash
# Flash a device over USB with day-1 Wi-Fi + Core settings from firmware/secrets.local.ini
# DEVICE_MODEL selects the board (default: catalog default in firmware/products.json, stick-s3).
#   --lang pl    starting Stick UI language (also [stick] lang= in secrets.local.ini)
#   --monitor    open serial monitor after flash
set -euo pipefail

LANG_ARG=""
MONITOR="${MONITOR:-0}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --lang) LANG_ARG="${2:-}"; shift 2 ;;
    --lang=*) LANG_ARG="${1#--lang=}"; shift ;;
    --monitor) MONITOR=1; shift ;;
    *) echo "Unknown arg: $1 (use --lang <code> / --monitor)"; exit 1 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/device-model.sh
source "$ROOT/scripts/lib/device-model.sh"
device_model_resolve
# Bench flashing builds the *dev* env: full diagnostics, and it seeds Wi-Fi/Core
# from secrets.local.ini. The release env (pioEnv) is for web flash + OTA and
# ships without diagnostics.
PIO_ENV="$(_dm_python get "$DEVICE_MODEL" devPioEnv 2>/dev/null || echo "$PIO_ENV")"
FW="$ROOT/firmware"
SECRETS="$FW/secrets.local.ini"
PIO_BIN="${PIO_BIN:-}"

if [[ -z "$PIO_BIN" ]]; then
  if [[ -x "$ROOT/.venv-pio/bin/pio" ]]; then
    PIO_BIN="$ROOT/.venv-pio/bin/pio"
  elif command -v pio >/dev/null 2>&1; then
    PIO_BIN="$(command -v pio)"
  else
    echo "PlatformIO not found. Install with:"
    echo "  python3 -m venv .venv-pio && .venv-pio/bin/pip install platformio"
    exit 1
  fi
fi

if [[ ! -f "$SECRETS" ]]; then
  echo "Missing $SECRETS"
  echo "Copy firmware/secrets.local.ini.example → firmware/secrets.local.ini and fill Wi-Fi + CORE host."
  exit 1
fi

ini_get() {
  local section="$1" key="$2"
  awk -F' *= *' -v s="[$section]" -v k="$key" '
    $0 ~ /^\[/ { cur=$0 }
    cur==s && $1==k { gsub(/\r/, "", $2); print $2; exit }
  ' "$SECRETS"
}

SSID="$(ini_get wifi ssid)"
PASS="$(ini_get wifi password)"
HOST="$(ini_get core host)"
PORT="$(ini_get core port)"
PORT="${PORT:-8081}"
STICK_LANG="${LANG_ARG:-$(ini_get stick lang)}"

if [[ -z "$SSID" || -z "$HOST" ]]; then
  echo "secrets.local.ini needs [wifi] ssid and [core] host"
  exit 1
fi

echo "Flash ${DEVICE_DISPLAY_NAME} (${PIO_ENV}) → WiFi='$SSID' Core=$HOST:$PORT lang=${STICK_LANG:-default}"
cd "$FW"

# Escape for C string macros
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# PLATFORMIO_BUILD_FLAGS merges with build_flags in platformio.ini (PIO 6.x).
# --project-option is not valid on `pio run`.
# PLATFORMIO_BUILD_FLAGS is tokenized on spaces; use -D KEY=\"value\" so quotes reach the compiler.
export PLATFORMIO_BUILD_FLAGS="-D WIFI_SSID=\\\"$(esc "$SSID")\\\" -D WIFI_PASS=\\\"$(esc "$PASS")\\\" -D CORE_HOST=\\\"$(esc "$HOST")\\\" -D CORE_PORT=$PORT"
if [[ -n "$STICK_LANG" ]]; then
  PLATFORMIO_BUILD_FLAGS="$PLATFORMIO_BUILD_FLAGS -D STICK_LANG=\\\"$(esc "$STICK_LANG")\\\""
fi

UPLOAD_PORT="${UPLOAD_PORT:-}"
if [[ -z "$UPLOAD_PORT" ]]; then
  for p in /dev/cu.usbmodem* /dev/cu.usbserial*; do
    if [[ -e "$p" ]]; then
      UPLOAD_PORT="$p"
      break
    fi
  done
fi

if [[ -n "$UPLOAD_PORT" ]]; then
  echo "Upload port: $UPLOAD_PORT"
  "$PIO_BIN" run -e "$PIO_ENV" -t upload --upload-port "$UPLOAD_PORT"
else
  echo "No /dev/cu.usbmodem* found — PIO will auto-detect (plug in Stick if missing)."
  "$PIO_BIN" run -e "$PIO_ENV" -t upload
fi

# Build flag only seeds an empty NVS `lang`; YBLANG overrides one left from an earlier pairing.
if [[ -n "$STICK_LANG" ]]; then
  PY="$ROOT/.venv-pio/bin/python"
  [[ -x "$PY" ]] || PY="python3"
  sleep 2
  "$PY" "$ROOT/scripts/stick-lang.py" "$STICK_LANG" ${UPLOAD_PORT:+"$UPLOAD_PORT"} ||
    echo "warn: YBLANG not confirmed — Stick keeps STICK_LANG seed only if NVS lang was empty"
fi

if [[ "$MONITOR" == "1" ]]; then
  echo "Serial monitor @ 115200 (Ctrl-C to quit)"
  "$PIO_BIN" device monitor -b 115200
fi
