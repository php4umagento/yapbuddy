#!/usr/bin/env python3
"""Set a Stick's starting UI language over USB (YBLANG serial command, fw 0.3.108+).

Usage:
  scripts/stick-lang.py pl                # auto-detect /dev/cu.usbmodem*
  scripts/stick-lang.py es /dev/cu.usbmodem101
  scripts/stick-lang.py --get             # print current lang

Codes: en en-GB en-US en-CA pl fr fr-CA es es-MX hi. Core's buddy speakingLanguage
overwrites this after pairing. Run with the PlatformIO venv (ships pyserial):
  .venv-pio/bin/python scripts/stick-lang.py pl
"""

import glob
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial missing — run with .venv-pio/bin/python or pip install pyserial")

LANGS = {"en", "en-gb", "en-us", "en-ca", "pl", "fr", "fr-ca", "es", "es-mx", "hi"}


def find_port():
    ports = sorted(glob.glob("/dev/cu.usbmodem*") + glob.glob("/dev/cu.usbserial*")
                   + glob.glob("/dev/ttyACM*") + glob.glob("/dev/ttyUSB*"))
    if not ports:
        sys.exit("No Stick serial port found — plug in USB or pass the port.")
    return ports[0]


def read_line(ser, prefix, timeout):
    end = time.time() + timeout
    buf = b""
    while time.time() < end:
        chunk = ser.read(256)
        if not chunk:
            continue
        buf += chunk
        while b"\n" in buf:
            raw, buf = buf.split(b"\n", 1)
            line = raw.decode("utf-8", "replace").strip()
            if line.startswith(prefix):
                return line
    return None


def main():
    args = [a for a in sys.argv[1:] if a]
    if not args or args[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    get_only = args[0] == "--get"
    lang = None if get_only else args[0]
    if lang is not None and lang.lower().replace("_", "-") not in LANGS:
        sys.exit(f"Unsupported lang '{lang}'. Use one of: {', '.join(sorted(LANGS))}")
    port = args[1] if len(args) > 1 else find_port()

    cmd = "YBLANG" if get_only else f"YBLANG lang={lang}"
    with serial.Serial(port, 115200, timeout=0.2) as ser:
        # Opening the port may reboot the Stick; wait for its boot banner, then send.
        read_line(ser, "YBREADY", 6)
        for _ in range(4):
            ser.write((cmd + "\n").encode())
            ser.flush()
            reply = read_line(ser, "YBLANG", 3)
            if reply:
                print(f"{port}: {reply}")
                return 1 if "err=" in reply else 0
    sys.exit(f"{port}: no YBLANG reply (firmware older than 0.3.108?)")


if __name__ == "__main__":
    sys.exit(main())
