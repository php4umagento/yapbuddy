import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import postgres from "postgres";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { firmwareReleases } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";

const ROOT = join(import.meta.dirname, "../../../..");
const LIB = join(ROOT, "scripts/lib/device-model.sh");

/** Two-board catalog: proves the shell pipeline is model-driven, not stick-s3 hardcoded. */
const fixture = {
  "stick-s3": {
    displayName: "M5StickS3",
    pioEnv: "m5stick-s3",
    kind: "stick",
    chipFamily: "ESP32-S3",
    default: true,
  },
  "test-board": {
    displayName: "Test Board",
    pioEnv: "test-board-env",
    kind: "desk",
    chipFamily: "ESP32-C6",
  },
};

let dir = "";
let catalog = "";

function sh(script: string, env: Record<string, string> = {}): string {
  return execFileSync("bash", ["-c", `set -euo pipefail; source "${LIB}"; ${script}`], {
    env: { ...process.env, PRODUCTS_JSON: catalog, ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "yb-products-"));
  catalog = join(dir, "products.json");
  writeFileSync(catalog, JSON.stringify(fixture));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("scripts/lib/device-model.sh", () => {
  it("defaults to the catalog default model", () => {
    expect(sh('device_model_resolve; echo "$DEVICE_MODEL|$PIO_ENV|$CHIP_FAMILY"')).toBe(
      "stick-s3|m5stick-s3|ESP32-S3",
    );
  });

  it("resolves a second board's build env and chip from the catalog", () => {
    expect(
      sh('device_model_resolve; echo "$DEVICE_MODEL|$PIO_ENV|$CHIP_FAMILY"', {
        DEVICE_MODEL: "test-board",
      }),
    ).toBe("test-board|test-board-env|ESP32-C6");
  });

  it("rejects unknown or malformed models", () => {
    expect(() => sh("device_model_resolve", { DEVICE_MODEL: "nope-board" })).toThrow();
    expect(() => sh("device_model_resolve", { DEVICE_MODEL: "../etc" })).toThrow();
  });

  it("keys storage per model", () => {
    expect(sh("firmware_object_key stick-s3 1.2.3")).toBe("firmware/stick-s3/1.2.3/firmware.bin");
    expect(sh("firmware_object_key test-board 1.2.3")).toBe(
      "firmware/test-board/1.2.3/firmware.bin",
    );
    expect(() => sh("firmware_object_key stick-s3 '1.0;drop'")).toThrow();
  });

  it("writes a web-flash manifest with the model's chip family", () => {
    const stick = JSON.parse(sh("device_model_resolve; web_flash_manifest_json 1.0.0"));
    expect(stick.name).toBe("YapBuddy Stick");
    expect(stick.deviceModel).toBe("stick-s3");
    expect(stick.builds[0].chipFamily).toBe("ESP32-S3");
    const other = JSON.parse(
      sh("device_model_resolve; web_flash_manifest_json 1.0.0", { DEVICE_MODEL: "test-board" }),
    );
    expect(other.name).toBe("YapBuddy Test Board");
    expect(other.builds[0].chipFamily).toBe("ESP32-C6");
  });

  it("release SQL deactivates only the same model", () => {
    const sql = sh("firmware_release_sql test-board 1.0.0 abc 10 firmware/test-board/1.0.0/firmware.bin fw_x");
    expect(sql).toContain("WHERE device_model = 'test-board' AND channel = 'stable' AND active = true");
    expect(sql).toContain("ON CONFLICT (device_model, version)");
  });

  it("the real firmware/products.json resolves stick-s3 by default", () => {
    const out = execFileSync(
      "bash",
      ["-c", `source "${LIB}"; device_model_resolve; echo "$DEVICE_MODEL|$PIO_ENV"`],
      { env: { ...process.env, PRODUCTS_JSON: "", DEVICE_MODEL: "" }, encoding: "utf8" },
    ).trim();
    expect(out).toBe("stick-s3|m5stick-s3-release");
  });

  it("ship targets are every model (default first) unless DEVICE_MODEL narrows them", () => {
    expect(sh("device_model_targets", { DEVICE_MODEL: "" }).split("\n")).toEqual([
      "stick-s3",
      "test-board",
    ]);
    expect(sh("device_model_targets", { DEVICE_MODEL: "test-board" })).toBe("test-board");
  });

  it("the real catalog ships stick-s3 and amoled-216 release envs", () => {
    const real = { PRODUCTS_JSON: join(ROOT, "firmware/products.json"), DEVICE_MODEL: "" };
    expect(sh("device_model_targets", real).split("\n")).toEqual(["stick-s3", "amoled-216"]);
    expect(
      sh('device_model_resolve; echo "$PIO_ENV|$CHIP_FAMILY"', { ...real, DEVICE_MODEL: "amoled-216" }),
    ).toBe("amoled-216-release|ESP32-S3");
  });

  it("refuses images larger than the ota_0 slot", () => {
    const parts = join(dir, "partitions.csv");
    writeFileSync(parts, "# Name, Type, SubType, Offset, Size\nnvs, data, nvs, 0x9000, 0x5000,\napp0, app, ota_0, 0x10000, 0x10,\n");
    const small = join(dir, "small.bin");
    const big = join(dir, "big.bin");
    writeFileSync(small, Buffer.alloc(16));
    writeFileSync(big, Buffer.alloc(17));
    expect(sh("firmware_ota_slot_bytes", { PARTITIONS_CSV: parts })).toBe("16");
    expect(sh(`firmware_assert_fits "${small}" && echo ok`, { PARTITIONS_CSV: parts })).toBe("ok");
    expect(() => sh(`firmware_assert_fits "${big}"`, { PARTITIONS_CSV: parts })).toThrow();
    expect(Number(sh("firmware_ota_slot_bytes", { PARTITIONS_CSV: "" }))).toBe(0x330000);
  });
});

const url = integrationDbUrl();

describe.runIf(Boolean(url))("publish SQL from scripts against Postgres (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  /** Single connection, like psql: the script SQL carries its own BEGIN/COMMIT. */
  const psql = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const major = 60 + (Date.now() % 9);
  const minor = Date.now() % 1000;
  const v1 = `${major}.${minor}.1`;
  const v2 = `${major}.${minor}.2`;
  /** Unique slugs: never touch the desk's real stick-s3 release or parallel suites. */
  const A = `sql-a-${Date.now() % 1_000_000}`;
  const B = `sql-b-${Date.now() % 1_000_000}`;

  beforeAll(() => runMigrations(url!));
  afterAll(async () => {
    await db.delete(firmwareReleases).where(inArray(firmwareReleases.deviceModel, [A, B]));
    await sql.end({ timeout: 5 });
    await psql.end({ timeout: 5 });
  });

  const publish = async (model: string, version: string, sha: string) => {
    const key = sh(`firmware_object_key ${model} ${version}`);
    const id = sh(`firmware_release_id ${model} ${version}`);
    await psql.unsafe(sh(`firmware_release_sql ${model} ${version} ${sha} 100 ${key} ${id}`));
  };
  const active = async (model: string) =>
    (
      await db
        .select()
        .from(firmwareReleases)
        .where(
          and(
            eq(firmwareReleases.deviceModel, model),
            eq(firmwareReleases.active, true),
            eq(firmwareReleases.channel, "stable"),
          ),
        )
    ).map((r) => r.version);

  it("same version for two models coexists; each model keeps one active release", async () => {
    await publish(A, v1, "a".repeat(64));
    await publish(B, v1, "b".repeat(64));
    await publish(B, v2, "c".repeat(64));

    expect(await active(B)).toEqual([v2]);
    expect(await active(A)).toEqual([v1]);

    const rows = await db
      .select()
      .from(firmwareReleases)
      .where(and(eq(firmwareReleases.version, v1), inArray(firmwareReleases.deviceModel, [A, B])));
    expect(rows.map((r) => `${r.deviceModel}:${r.objectKey}`).sort()).toEqual([
      `${A}:firmware/${A}/${v1}/firmware.bin`,
      `${B}:firmware/${B}/${v1}/firmware.bin`,
    ]);
  });

  it("re-publishing the same (model, version) upserts instead of duplicating", async () => {
    await publish(B, v2, "d".repeat(64));
    const rows = await db
      .select()
      .from(firmwareReleases)
      .where(and(eq(firmwareReleases.deviceModel, B), eq(firmwareReleases.version, v2)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sha256).toBe("d".repeat(64));
  });
});
