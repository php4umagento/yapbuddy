"""Make ricmoo/QRCode 0.0.1 compile as C23 (`bool` is a keyword)."""

from pathlib import Path

OLD = """#ifndef __cplusplus
typedef unsigned char bool;
static const bool false = 0;
static const bool true = 1;
#endif
"""
NEW = "#include <stdbool.h>\n"


def patch_qrcode_header(path: Path) -> str:
    text = path.read_text()
    if OLD in text:
        path.write_text(text.replace(OLD, NEW, 1))
        return "patched"
    if "#include <stdbool.h>" in text and "typedef unsigned char bool;" not in text:
        return "already"
    raise SystemExit(f"QRCode header has an unexpected bool typedef: {path}")


def patch_libdeps(libdeps: Path) -> list[str]:
    results: list[str] = []
    for hdr in sorted(libdeps.glob("*/QRCode/src/qrcode.h")):
        results.append(f"{patch_qrcode_header(hdr)} {hdr}")
    return results
