#!/usr/bin/env bash
# Build a generic device binary (no baked Wi‑Fi) and publish ESP Web Tools manifest
# under apps/web/public/firmware/{DEVICE_MODEL}/ for /setup/flash.
#
# Version source of truth: firmware/VERSION
#   ./scripts/prepare-web-flash.sh           # bump patch, then build
#   ./scripts/prepare-web-flash.sh --bump minor
#   ./scripts/prepare-web-flash.sh --no-bump # rebuild same version
#
# Env: DEVICE_MODEL — one board only. Unset = every model in firmware/products.json
#      (one shared VERSION bump, then one build per board).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/device-model.sh
source "$ROOT/scripts/lib/device-model.sh"
TARGETS=()
while IFS= read -r m; do [[ -n "$m" ]] && TARGETS+=("$m"); done < <(device_model_targets)

FW="$ROOT/firmware"
VERSION_FILE="$FW/VERSION"
BUMP="patch" # default: every web-flash build gets a new version

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-bump) BUMP=""; shift ;;
    --bump)
      BUMP="${2:-patch}"
      shift 2
      ;;
    --bump=*)
      BUMP="${1#--bump=}"
      shift
      ;;
    -h|--help)
      echo "Usage: [DEVICE_MODEL=…] $0 [--bump patch|minor|major] [--no-bump]"
      exit 0
      ;;
    *)
      echo "Unknown arg: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$VERSION_FILE" ]]; then
  echo "0.1.0" > "$VERSION_FILE"
fi

bump_semver() {
  local ver="$1" part="$2"
  local major minor patch
  IFS=. read -r major minor patch <<<"${ver%%-*}"
  major=${major:-0}; minor=${minor:-0}; patch=${patch:-0}
  case "$part" in
    major) major=$((major + 1)); minor=0; patch=0 ;;
    minor) minor=$((minor + 1)); patch=0 ;;
    patch) patch=$((patch + 1)) ;;
    *) echo "Invalid bump: $part (use patch|minor|major)" >&2; exit 1 ;;
  esac
  echo "${major}.${minor}.${patch}"
}

CURRENT="$(tr -d '[:space:]' < "$VERSION_FILE")"
if [[ -n "$BUMP" ]]; then
  VERSION="$(bump_semver "$CURRENT" "$BUMP")"
  echo "$VERSION" > "$VERSION_FILE"
  echo "Bumped firmware VERSION: $CURRENT → $VERSION"
else
  VERSION="$CURRENT"
  echo "Firmware VERSION: $VERSION (no bump)"
fi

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

unset PLATFORMIO_BUILD_FLAGS || true

build_one() {
  DEVICE_MODEL="$1"
  device_model_resolve
  # Served by Next at /firmware/... — must NOT use /files/ (Caddy → MinIO).
  local out="$ROOT/apps/web/public/firmware/${DEVICE_MODEL}"
  echo "Building ${DEVICE_DISPLAY_NAME} (${DEVICE_MODEL}, pio env ${PIO_ENV}) firmware $VERSION (no WIFI_* flags)…"
  # Builds the *release* env (PIO_ENV from products.json pioEnv), not the bench env.
  (cd "$FW" && "$PIO_BIN" run -e "$PIO_ENV")

  local build="$FW/.pio/build/${PIO_ENV}" f
  for f in bootloader.bin partitions.bin firmware.bin; do
    if [[ ! -f "$build/$f" ]]; then
      echo "Missing build artefact: $build/$f"
      exit 1
    fi
  done
  firmware_assert_fits "$build/firmware.bin"

  mkdir -p "$out"
  cp "$build/bootloader.bin" "$build/partitions.bin" "$build/firmware.bin" "$out/"

  # Write the app image to both OTA slots. After a Wi‑Fi OTA the device often boots
  # ota_1; flashing only ota_0 (0x10000) leaves the old build running.
  web_flash_manifest_json "$VERSION" > "$out/manifest.json"

  echo "Web flash ready: ${DEVICE_MODEL} v${VERSION}"
  echo "  $out/manifest.json"
}

for m in "${TARGETS[@]}"; do
  build_one "$m"
done
echo "Open /setup/flash (Chrome/Edge) → Connect & install → Improv Wi‑Fi → Send Core URL."
