#!/usr/bin/env bash
# Flash command checks with fake ports and a fake esptool. No hardware is touched.
set -euo pipefail
src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
source "$src/common.sh"
source "$src/flash.sh"

fixture=$(mktemp -d "${TMPDIR:-/tmp}/yb flash.XXXXXX")
trap 'rm -rf -- "$fixture"' EXIT
images="$fixture/apps/web/public/firmware/stick-s3"
mkdir -p "$images" "$fixture/firmware"
echo 1.2.3 > "$fixture/firmware/VERSION"
for f in bootloader partitions firmware; do echo x > "$images/$f.bin"; done
manifest() {
  cat > "$images/manifest.json" <<JSON
{"version": "$1", "builds": [{"chipFamily": "ESP32-S3", "parts": [
  {"path": "bootloader.bin?v=$1", "offset": 0},
  {"path": "partitions.bin?v=$1", "offset": 32768},
  {"path": "firmware.bin?v=$1", "offset": 65536},
  {"path": "firmware.bin?v=$1", "offset": 3407872}]}]}
JSON
}
manifest 1.2.3
: > "$fixture/port0"
: > "$fixture/port1"

fake_ports="$fixture/port0"
# Paths contain a space, so keep one port per line.
flash_ports() { [[ -z "$fake_ports" ]] || printf '%s\n' "$fake_ports"; }
flash_port_busy() { [[ "${fake_busy:-}" == 1 ]]; }
flash_tool() { printf '%s\n' "$fixture/esptool"; }
cat > "$fixture/esptool" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$(dirname "$0")/calls"
STUB
chmod +x "$fixture/esptool"

run() { (flash_main "$fixture" "$@") >"$fixture/out" 2>&1 </dev/null; }
refuses() {
  local why=$1
  shift
  rm -f "$fixture/calls"
  if run "$@"; then echo "Expected refusal: $why" >&2; exit 1; fi
  [[ ! -e "$fixture/calls" ]] || { echo "Flashed despite: $why" >&2; exit 1; }
}

run stick-s3 --yes
grep -F -- '--chip esp32s3' "$fixture/calls" >/dev/null
grep -F -- "--port $fixture/port0" "$fixture/calls" >/dev/null
grep -F -- "0 $images/bootloader.bin 32768 $images/partitions.bin 65536 $images/firmware.bin 3407872 $images/firmware.bin" "$fixture/calls" >/dev/null
if grep -F -- '--erase-all' "$fixture/calls" >/dev/null; then echo 'Erased without --erase' >&2; exit 1; fi
run stick-s3 --yes --erase
grep -F -- '--erase-all' "$fixture/calls" >/dev/null

refuses 'no confirmation without a terminal' stick-s3
refuses 'no board without a terminal' --yes
refuses 'unknown board' toaster --yes
fake_busy=1 refuses 'port in use' stick-s3 --yes
fake_ports= refuses 'no port' stick-s3 --yes
fake_ports="$fixture/port0"$'\n'"$fixture/port1" refuses 'two ports and no --port' stick-s3 --yes
fake_ports="$fixture/port0"$'\n'"$fixture/port1" run stick-s3 --yes --port "$fixture/port1"
grep -F -- "--port $fixture/port1" "$fixture/calls" >/dev/null
refuses 'missing port path' stick-s3 --yes --port "$fixture/absent"
if [[ $(id -u) != 0 ]]; then
  chmod 000 "$fixture/port0"
  refuses 'no permission' stick-s3 --yes
  grep -F 'No permission' "$fixture/out" >/dev/null
  chmod 600 "$fixture/port0"
fi
manifest 1.2.2
run stick-s3 --yes
grep -F 'older or different' "$fixture/out" >/dev/null
rm "$images/firmware.bin"
refuses 'missing image' stick-s3 --yes

echo 'Flash command checks passed.'
