#!/usr/bin/env python3
"""Sign a firmware.bin SHA-256 with the desk Ed25519 private key.

Signature covers the raw 32-byte digest (not the hex string). Output is
base64url (no padding) for the firmware.offer `sig` field / DB column.

Usage:
  .venv-pio/bin/python scripts/ota-sign.py path/to/firmware.bin
  .venv-pio/bin/python scripts/ota-sign.py --sha256 <64-hex>
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import load_pem_private_key

ROOT = Path(__file__).resolve().parents[1]
PRIV = ROOT / "secrets" / "ota-ed25519-private.pem"


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("bin", nargs="?", help="firmware.bin to hash+sign")
    ap.add_argument("--sha256", help="64-char hex digest (skips hashing a file)")
    args = ap.parse_args()

    if not PRIV.is_file():
        print(f"missing {PRIV} — run scripts/ota-gen-keys.py", file=sys.stderr)
        return 1

    if args.sha256:
        hx = args.sha256.strip().lower()
        if len(hx) != 64 or any(c not in "0123456789abcdef" for c in hx):
            print("bad --sha256", file=sys.stderr)
            return 1
        digest = bytes.fromhex(hx)
    elif args.bin:
        data = Path(args.bin).read_bytes()
        digest = hashlib.sha256(data).digest()
        print(f"sha256 {digest.hex()}", file=sys.stderr)
    else:
        ap.print_help()
        return 1

    priv = load_pem_private_key(PRIV.read_bytes(), password=None)
    assert isinstance(priv, Ed25519PrivateKey)
    sig = priv.sign(digest)
    assert len(sig) == 64
    print(b64url(sig))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
