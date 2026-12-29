# ricmoo/QRCode 0.0.1 typedefs `bool` in C. GCC 14+ defaults to C23, where
# `bool` is a keyword, so amoled-216-release fails on the GitHub runner.
Import("env")
import sys
from pathlib import Path

sys.path.append(str(Path(env["PROJECT_DIR"]) / "scripts"))
from patch_qrcode_lib import patch_libdeps

libdeps = Path(env["PROJECT_LIBDEPS_DIR"])
results = patch_libdeps(libdeps)
if not results:
    print("QRCode not installed yet — skip bool patch")
else:
    for line in results:
        print(f"QRCode {line}")
