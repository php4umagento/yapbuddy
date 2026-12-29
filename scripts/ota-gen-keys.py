#!/usr/bin/env python3
"""Generate (or refresh) Ed25519 keypair for firmware OTA signatures.

Private key → secrets/ota-ed25519-private.pem (gitignored)
Public key  → firmware/include/ota_pubkey.h (committed; Stick verifies against this)
"""
from __future__ import annotations

from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import load_pem_private_key

ROOT = Path(__file__).resolve().parents[1]
SECRETS = ROOT / "secrets"
PRIV = SECRETS / "ota-ed25519-private.pem"
PUB_RAW = SECRETS / "ota-ed25519-public.raw"
PUB_H = ROOT / "firmware" / "include" / "ota_pubkey.h"


def main() -> None:
    SECRETS.mkdir(exist_ok=True)
    if PRIV.exists():
        priv = load_pem_private_key(PRIV.read_bytes(), password=None)
        print(f"reusing {PRIV}")
    else:
        priv = Ed25519PrivateKey.generate()
        PRIV.write_bytes(
            priv.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.PKCS8,
                encryption_algorithm=serialization.NoEncryption(),
            )
        )
        print(f"wrote {PRIV}")

    raw = priv.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    assert len(raw) == 32
    PUB_RAW.write_bytes(raw)
    lines = ", ".join(f"0x{b:02x}" for b in raw)
    PUB_H.write_text(
        "#pragma once\n"
        "// Ed25519 public key for OTA image signatures (32 bytes).\n"
        "// Private key: secrets/ota-ed25519-private.pem (gitignored).\n"
        "// Regenerate: .venv-pio/bin/python scripts/ota-gen-keys.py\n"
        "#include <stdint.h>\n"
        "static const uint8_t OTA_ED25519_PUBKEY[32] = {\n"
        f"  {lines}\n"
        "};\n"
    )
    print(f"wrote {PUB_H}")
    print(f"pub hex {raw.hex()}")


if __name__ == "__main__":
    main()
