#!/usr/bin/env python3
"""Embed firmware/assets/boot_hello.wav as a C header for M5StickS3 playback."""

from __future__ import annotations

import subprocess
import sys
import wave
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
WAV_PATH = REPO_ROOT / "firmware" / "assets" / "boot_hello.wav"
OUT_DIR = REPO_ROOT / "firmware" / "src" / "sounds"
OUT_HEADER = OUT_DIR / "boot_hello.h"

TARGET_RATE = 16000
MAX_BYTES = 40 * 1024


def wav_duration_sec(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def trim_silence_ffmpeg(path: Path) -> None:
    """In-place trim via ffmpeg silenceremove (16 kHz mono assumed)."""
    tmp = path.with_suffix(".trim.wav")
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-af",
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB:"
        "stop_periods=1:stop_silence=0.05:stop_threshold=-40dB",
        "-ar",
        str(TARGET_RATE),
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        str(tmp),
    ]
    subprocess.run(cmd, check=True)
    tmp.replace(path)


def emit_header(wav: bytes) -> None:
    lines = [
        "#pragma once",
        "#include <stddef.h>",
        "#include <stdint.h>",
        "",
        "static const uint8_t BOOT_HELLO_WAV[] = {",
    ]
    row: list[str] = []
    for i, b in enumerate(wav):
        row.append(f"0x{b:02X}")
        if len(row) == 16:
            lines.append("  " + ", ".join(row) + ",")
            row = []
    if row:
        lines.append("  " + ", ".join(row))
    lines.append("};")
    lines.append(f"static const size_t BOOT_HELLO_WAV_LEN = {len(wav)};")
    lines.append("")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_HEADER.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    if not WAV_PATH.is_file():
        print(f"Missing {WAV_PATH}", file=sys.stderr)
        sys.exit(1)

    dur = wav_duration_sec(WAV_PATH)
    if dur > 1.25 or WAV_PATH.stat().st_size > MAX_BYTES:
        print(f"Trimming ({dur:.2f}s, {WAV_PATH.stat().st_size} bytes)...")
        trim_silence_ffmpeg(WAV_PATH)
        dur = wav_duration_sec(WAV_PATH)

    wav = WAV_PATH.read_bytes()
    emit_header(wav)

    print(f"{WAV_PATH.relative_to(REPO_ROOT)}: {len(wav)} bytes, {dur:.3f}s")
    print(f"{OUT_HEADER.relative_to(REPO_ROOT)}")
    print(f"BOOT_HELLO_WAV_LEN = {len(wav)}")


if __name__ == "__main__":
    main()