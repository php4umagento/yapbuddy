# shellcheck shell=bash
# Shared hardware-model helpers for firmware build / publish / OTA scripts.
# Source of truth: firmware/products.json (mirrored in packages/protocol/src/deviceModels.ts).
#
#   source "$ROOT/scripts/lib/device-model.sh"
#   device_model_resolve            # DEVICE_MODEL (default from catalog) → PIO_ENV, CHIP_FAMILY, DEVICE_DISPLAY_NAME
#   device_model_targets            # DEVICE_MODEL if set, else every catalog model (default first)
#   firmware_assert_fits "$BIN"     # refuse images larger than the ota_0 slot
#   firmware_object_key "$DEVICE_MODEL" "$VERSION"
#   firmware_release_sql "$DEVICE_MODEL" "$VERSION" "$SHA" "$SIZE" "$KEY" "$ID"
#
# PRODUCTS_JSON may point at another catalog (tests use a two-board fixture).

_DM_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PRODUCTS_JSON="${PRODUCTS_JSON:-$_DM_ROOT/firmware/products.json}"

_dm_python() {
  python3 - "$PRODUCTS_JSON" "$@" <<'PY'
import json, re, sys
path, op, *args = sys.argv[1:]
cat = json.load(open(path))
if op == "default":
    d = [k for k, v in cat.items() if v.get("default")]
    if len(d) != 1:
        sys.exit(f"products.json must have exactly one default model, got {d}")
    print(d[0])
elif op == "get":
    model, field = args
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,31}", model):
        sys.exit(f"invalid device model slug: {model!r}")
    if model not in cat:
        sys.exit(f"unknown device model {model!r} (known: {', '.join(sorted(cat))})")
    print(cat[model][field])
elif op == "list":
    print("\n".join(sorted(cat, key=lambda k: (not cat[k].get("default"), k))))
PY
}

device_model_default() { _dm_python default; }
device_model_list() { _dm_python list; }

# Models a ship command acts on: DEVICE_MODEL if set, else every catalog model.
device_model_targets() {
  if [[ -n "${DEVICE_MODEL:-}" ]]; then
    echo "$DEVICE_MODEL"
  else
    device_model_list
  fi
}

# Bytes in one OTA app slot (ota_0) from firmware/partitions.csv.
firmware_ota_slot_bytes() {
  local csv="${PARTITIONS_CSV:-$_DM_ROOT/firmware/partitions.csv}"
  python3 -c '
import sys
for line in open(sys.argv[1]):
    f = [x.strip() for x in line.split(",")]
    if len(f) > 4 and not f[0].startswith("#") and f[2] == "ota_0":
        print(int(f[4], 0)); break
' "$csv"
}

# Fails when an app image cannot fit the OTA slot (Wi-Fi OTA would brick mid-write).
firmware_assert_fits() {
  local bin="$1" size slot
  size=$(wc -c < "$bin" | tr -d ' ')
  slot="$(firmware_ota_slot_bytes)"
  if [[ -z "$slot" || "$slot" -le 0 ]]; then
    echo "Could not read ota_0 size from partitions.csv" >&2
    return 1
  fi
  if [[ "$size" -gt "$slot" ]]; then
    echo "firmware.bin is ${size} bytes; OTA slot is ${slot} — resize firmware/partitions.csv" >&2
    return 1
  fi
}

# Sets DEVICE_MODEL (validated against catalog), PIO_ENV, CHIP_FAMILY, DEVICE_DISPLAY_NAME.
device_model_resolve() {
  DEVICE_MODEL="${DEVICE_MODEL:-$(device_model_default)}"
  PIO_ENV="$(_dm_python get "$DEVICE_MODEL" pioEnv)" || return 1
  CHIP_FAMILY="$(_dm_python get "$DEVICE_MODEL" chipFamily)" || return 1
  DEVICE_DISPLAY_NAME="$(_dm_python get "$DEVICE_MODEL" displayName)" || return 1
  export DEVICE_MODEL PIO_ENV CHIP_FAMILY DEVICE_DISPLAY_NAME
}

firmware_object_key() {
  local model="$1" version="$2"
  if [[ ! "$version" =~ ^v?[0-9A-Za-z.+-]+$ ]]; then
    echo "invalid firmware version: $version" >&2
    return 1
  fi
  echo "firmware/${model}/${version}/firmware.bin"
}

# Activates (model, version) as stable; only deactivates releases of the same model.
# Optional 7th arg: ed25519_sig (base64url over raw SHA-256 digest).
firmware_release_sql() {
  local model="$1" version="$2" sha="$3" size="$4" key="$5" id="$6" sig="${7:-}"
  local sig_sql="NULL"
  if [[ -n "$sig" ]]; then
    sig_sql="'${sig}'"
  fi
  cat <<SQL
BEGIN;
UPDATE firmware_releases SET active = false
  WHERE device_model = '${model}' AND channel = 'stable' AND active = true;
INSERT INTO firmware_releases (id, device_model, version, channel, sha256, size, object_key, ed25519_sig, active)
VALUES ('${id}', '${model}', '${version}', 'stable', '${sha}', ${size}, '${key}', ${sig_sql}, true)
ON CONFLICT (device_model, version) DO UPDATE SET
  sha256 = EXCLUDED.sha256,
  size = EXCLUDED.size,
  object_key = EXCLUDED.object_key,
  ed25519_sig = EXCLUDED.ed25519_sig,
  active = true,
  channel = 'stable';
COMMIT;
SQL
}

firmware_release_id() {
  local model="$1" version="$2"
  echo "fw_$(echo -n "${model}_${version}" | tr -c 'A-Za-z0-9' '_' | cut -c1-32)_$$"
}

# ESP Web Tools manifest. Offsets match firmware/partitions.csv (8 MB dual OTA: app0 0x10000, app1 0x340000).
web_flash_manifest_json() {
  local version="$1"
  local name="YapBuddy ${DEVICE_DISPLAY_NAME}"
  [[ "$(_dm_python get "$DEVICE_MODEL" kind)" == "stick" ]] && name="YapBuddy Stick"
  cat <<EOF
{
  "name": "${name}",
  "version": "${version}",
  "deviceModel": "${DEVICE_MODEL}",
  "new_install_prompt_erase": true,
  "builds": [{
    "chipFamily": "${CHIP_FAMILY}",
    "parts": [
      { "path": "bootloader.bin?v=${version}", "offset": 0 },
      { "path": "partitions.bin?v=${version}", "offset": 32768 },
      { "path": "firmware.bin?v=${version}", "offset": 65536 },
      { "path": "firmware.bin?v=${version}", "offset": 3407872 }
    ]
  }]
}
EOF
}
