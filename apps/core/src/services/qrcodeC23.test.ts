import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../../..");
const dir = mkdtempSync(join(tmpdir(), "yb-qrcode-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function compileC23(srcDir: string): { ok: boolean; out: string } {
  try {
    execFileSync(
      "cc",
      ["-std=c23", "-c", join(srcDir, "qrcode.c"), "-I", srcDir, "-o", join(srcDir, "qrcode.o")],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { ok: true, out: "" };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string };
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

describe("QRCode C23 bool patch", () => {
  it("unpatched ricmoo header fails to compile as C23", () => {
    const raw = join(dir, "raw");
    execFileSync("mkdir", ["-p", raw]);
    // Fixture is the upstream typedef, even after a local patched install.
    writeFileSync(
      join(raw, "qrcode.h"),
      `#ifndef __QRCODE_H_
#define __QRCODE_H_
#ifndef __cplusplus
typedef unsigned char bool;
static const bool false = 0;
static const bool true = 1;
#endif
#include <stdint.h>
typedef struct QRCode { uint8_t version; uint8_t size; uint8_t ecc; uint8_t mode; uint8_t mask; uint8_t *modules; } QRCode;
bool qrcode_getModule(QRCode *qrcode, uint8_t x, uint8_t y);
#endif
`,
    );
    writeFileSync(join(raw, "qrcode.c"), '#include "qrcode.h"\nbool qrcode_getModule(QRCode *q, uint8_t x, uint8_t y) { (void)q; (void)x; (void)y; return false; }\n');
    const result = compileC23(raw);
    expect(result.ok).toBe(false);
    expect(result.out).toMatch(/bool/);
  });

  it("patched header compiles as C23", () => {
    const patched = join(dir, "patched");
    execFileSync("mkdir", ["-p", patched]);
    copyFileSync(join(dir, "raw", "qrcode.h"), join(patched, "qrcode.h"));
    copyFileSync(join(dir, "raw", "qrcode.c"), join(patched, "qrcode.c"));
    execFileSync("python3", ["-c", `from pathlib import Path; import sys; sys.path.insert(0, ${JSON.stringify(join(ROOT, "firmware/scripts"))}); from patch_qrcode_lib import patch_qrcode_header; print(patch_qrcode_header(Path(${JSON.stringify(join(patched, "qrcode.h"))})))`], {
      encoding: "utf8",
    });
    const text = readFileSync(join(patched, "qrcode.h"), "utf8");
    expect(text).toContain("#include <stdbool.h>");
    expect(text).not.toContain("typedef unsigned char bool;");
    const result = compileC23(patched);
    expect(result.ok).toBe(true);
  });
});
