#!/usr/bin/env bash
# shellcheck shell=bash
# USB flashing of the ready-made device images, shared by both CLIs. Needs common.sh.
# Every step returns explicitly: callers may run this where `set -e` is off.

FLASH_ESPTOOL_VERSION=5.7.0

flash_usage() {
  cat <<'USAGE'
Usage: ./yapbuddy flash [stick-s3|amoled-216] [--port PATH] [--erase] [--yes]

  Writes the ready-made firmware to a device on USB. Without a board it asks.
  --port PATH   Serial port, when more than one is connected
  --erase       Erase everything first, including saved Wi-Fi and pairing
  --yes         Do not ask for confirmation
USAGE
}

flash_error() {
  printf '%s\n' "$*" >&2
  return 1
}

flash_ports() {
  local port
  for port in /dev/cu.usbmodem* /dev/cu.usbserial* /dev/ttyACM* /dev/ttyUSB*; do
    [[ -e "$port" ]] && printf '%s\n' "$port"
  done
  return 0
}

flash_port_busy() {
  command -v lsof >/dev/null 2>&1 && lsof -t "$1" >/dev/null 2>&1
}

flash_check_port() {
  local port=$1 group
  [[ -e "$port" ]] || { flash_error "Port $port does not exist. Reconnect the device with a data cable."; return 1; }
  if [[ ! -r "$port" || ! -w "$port" ]]; then
    printf 'No permission to open %s.\n' "$port" >&2
    if [[ "$(uname -s)" == Linux ]]; then
      group=$(stat -c %G "$port" 2>/dev/null) || group=dialout
      printf 'Run: sudo usermod -aG %s "$USER"  then log out and back in.\n' "$group" >&2
    fi
    return 1
  fi
  if flash_port_busy "$port"; then
    flash_error "Another program is using $port. Close serial monitors and the browser flasher, then retry."
    return 1
  fi
  if [[ "$(uname -s)" == Linux ]] && command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet ModemManager; then
    echo 'ModemManager is running and can grab the port. If flashing fails: sudo systemctl stop ModemManager' >&2
  fi
}

flash_python_ok() {
  python3 -I -c 'import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1
}

# Read-only report for `doctor`. Always succeeds: a server needs no device attached.
flash_doctor() {
  local root=$1 board version images=() line port problems found=0
  echo 'Flashing from this computer (only needed for ./yapbuddy flash):'
  if "$root/.venv-flash/bin/esptool" version >/dev/null 2>&1; then
    echo '  Tools: ready'
  elif flash_python_ok; then
    echo '  Tools: Python is ready; esptool is installed on the first flash'
  else
    echo '  Tools: needs Python 3.10 or newer with venv (macOS: brew install python; Ubuntu: sudo apt install python3-venv)'
  fi
  for board in stick-s3 amoled-216; do
    line="$root/apps/web/public/firmware/$board/manifest.json"
    version=missing
    if [[ -f "$line" ]]; then
      version=$(flash_manifest "$line" 2>/dev/null) || version=unreadable
      version=${version%%$'\n'*}
    fi
    images+=("$board $version")
  done
  printf '  Images: %s, %s (source %s)\n' "${images[0]}" "${images[1]}" \
    "$(tr -d '[:space:]' < "$root/firmware/VERSION" 2>/dev/null || echo unknown)"
  while IFS= read -r port; do
    [[ -n "$port" ]] || continue
    found=1
    if problems=$(flash_check_port "$port" 2>&1); then
      printf '  Device: %s is ready\n' "$port"
      [[ -z "$problems" ]] || printf '    %s\n' "$problems"
    else
      printf '  Device: %s\n' "$problems"
    fi
  done <<< "$(flash_ports)"
  [[ "$found" == 1 ]] || echo '  Device: none connected (use a USB data cable)'
}

# Prints the esptool path, installing it into a local environment on first use.
flash_tool() {
  local venv="$1/.venv-flash" assume_yes=$2
  if "$venv/bin/esptool" version >/dev/null 2>&1; then
    printf '%s\n' "$venv/bin/esptool"
    return 0
  fi
  flash_python_ok ||
    { flash_error 'Flashing needs Python 3.10 or newer (macOS: brew install python; Ubuntu: sudo apt install python3-venv).'; return 1; }
  if [[ "$assume_yes" != 1 ]]; then
    installer_confirm "Install esptool $FLASH_ESPTOOL_VERSION into .venv-flash (downloads from PyPI)?" ||
      { flash_error 'Cancelled. Nothing was flashed.'; return 1; }
  fi
  if ! python3 -I -m venv --clear "$venv" >&2 ||
    ! "$venv/bin/python" -I -m pip install --quiet --disable-pip-version-check "esptool==$FLASH_ESPTOOL_VERSION" >&2; then
    flash_error 'Could not install esptool. On Ubuntu run: sudo apt install python3-venv'
    return 1
  fi
  printf '%s\n' "$venv/bin/esptool"
}

# First line: version. Then "offset file" per part.
flash_manifest() {
  python3 -I - "$1" <<'PY'
import json, re, sys
manifest = json.load(open(sys.argv[1]))
build = manifest["builds"][0]
assert build["chipFamily"] == "ESP32-S3"
print(manifest["version"])
for part in build["parts"]:
    name = part["path"].split("?")[0]
    assert re.fullmatch(r"[A-Za-z0-9_-]+\.bin", name)
    print(int(part["offset"]), name)
PY
}

flash_main() {
  local root=$1 board='' port='' erase=0 assume_yes=0
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      stick-s3|amoled-216) board=$1 ;;
      --port) [[ $# -gt 1 ]] || { flash_usage >&2; return 2; }; port=$2; shift ;;
      --erase) erase=1 ;;
      --yes) assume_yes=1 ;;
      --help|-h) flash_usage; return 0 ;;
      *) flash_usage >&2; return 2 ;;
    esac
    shift
  done

  if [[ -z "$board" ]]; then
    local choice
    choice=$(installer_choose 'Which device is connected?' 'M5StickS3' 'Waveshare AMOLED 2.16') ||
      { flash_error 'Choose a board: ./yapbuddy flash stick-s3 or amoled-216.'; return 2; }
    if [[ "$choice" == M5StickS3 ]]; then board=stick-s3; else board=amoled-216; fi
  fi
  command -v python3 >/dev/null 2>&1 || { flash_error 'Flashing needs Python 3.10 or newer.'; return 1; }

  local images="$root/apps/web/public/firmware/$board" expected info='' version=''
  expected=$(tr -d '[:space:]' < "$root/firmware/VERSION" 2>/dev/null) || expected=''
  if [[ -f "$images/manifest.json" ]]; then
    info=$(flash_manifest "$images/manifest.json") || { flash_error "Invalid $images/manifest.json"; return 1; }
    version=${info%%$'\n'*}
  fi
  if [[ -z "$info" || "$version" != "$expected" ]]; then
    if [[ -x "$root/.venv-pio/bin/pio" ]] || command -v pio >/dev/null 2>&1; then
      if installer_confirm "Images are ${version:-missing}, source is $expected. Build $expected now (takes several minutes)?"; then
        DEVICE_MODEL=$board bash "$root/scripts/prepare-web-flash.sh" --no-bump || return 1
        info=$(flash_manifest "$images/manifest.json") || return 1
        version=${info%%$'\n'*}
      fi
    fi
    [[ -n "$info" ]] || { flash_error "No firmware images for $board. Build them with ./scripts/prepare-web-flash.sh --no-bump."; return 1; }
    [[ "$version" == "$expected" ]] ||
      printf 'Warning: the ready-made image %s is older or different from the source version %s.\n' "$version" "$expected" >&2
  fi

  local offset file parts=()
  while read -r offset file; do
    [[ -f "$images/$file" ]] || { flash_error "Missing firmware file: $images/$file"; return 1; }
    parts+=("$offset" "$images/$file")
  done <<< "${info#*$'\n'}"

  if [[ -z "$port" ]]; then
    local found=() line
    while IFS= read -r line; do
      [[ -z "$line" ]] || found+=("$line")
    done <<< "$(flash_ports)"
    case ${#found[@]} in
      0) flash_error 'No device found. Use a USB data cable. If it still does not show, put the board into download mode and retry.'; return 1 ;;
      1) port=${found[0]} ;;
      *) port=$(installer_choose 'Which serial port?' "${found[@]}") ||
           { printf 'Ports found: %s\n' "${found[*]}" >&2; flash_error 'Pass --port PATH.'; return 1; } ;;
    esac
  fi
  flash_check_port "$port" || return 1

  printf 'Firmware %s for %s on %s\n' "$version" "$board" "$port"
  if [[ "$assume_yes" != 1 ]]; then
    installer_confirm 'Replace the firmware on this device?' || { flash_error 'Cancelled. Nothing was flashed.'; return 1; }
    if [[ "$erase" == 0 ]] && installer_confirm 'Also erase everything (removes saved Wi-Fi and pairing)?'; then erase=1; fi
  fi

  local tool options=(write-flash)
  tool=$(flash_tool "$root" "$assume_yes") || return 1
  [[ "$erase" == 0 ]] || options+=(--erase-all)
  if ! "$tool" --chip esp32s3 --port "$port" --baud 921600 "${options[@]}" "${parts[@]}"; then
    flash_error 'Flashing failed. Put the board into download mode, check the cable and retry.'
    return 1
  fi
  printf 'Done. A device without saved Wi-Fi opens a YapBuddy-XXXX hotspot: join it from a phone, pick your Wi-Fi\n'
  printf 'and, for your own server, fill in the Server fields. Then pair it under Devices.\n'
}
