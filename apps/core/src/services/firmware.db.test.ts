import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { inArray } from "drizzle-orm";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { firmwareReleases } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";
import { FirmwareService } from "./firmware.js";
import { verifyOtaDownload } from "./otaSign.js";

const url = integrationDbUrl();

/**
 * Synthetic boards, unique per run: the service is model-generic, and parallel DB suites
 * (and the desk's real stick-s3 release) never share these active slots.
 */
const RUN = Date.now() % 1_000_000;
const MODEL = `db-a-${RUN}`;
const OTHER = `db-b-${RUN}`;

describe.runIf(Boolean(url))("FirmwareService (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  const env = loadEnv({
    BETTER_AUTH_SECRET: "test-only-secret-change-me-32chars!",
    S3_PUBLIC_URL: "https://staging.example/files",
    DATABASE_URL: url ?? "postgres://x/y",
  });
  const firmware = new FirmwareService(db, env);
  const major = 80 + (Date.now() % 10);
  const minor = Date.now() % 1000;
  const vOld = `${major}.${minor}.1`;
  const vNew = `${major}.${minor}.2`;
  const vHi = `${major}.${minor}.9`;
  const vLo = `${major}.${minor}.3`;
  const vShared = `${major}.${minor}.20`;
  const vOtherOnly = `${major}.${minor}.40`;

  beforeAll(() => runMigrations(url!));
  afterAll(async () => {
    await db.delete(firmwareReleases).where(inArray(firmwareReleases.deviceModel, [MODEL, OTHER]));
    await sql.end({ timeout: 5 });
  });

  it("publish activates one stable release and check offers only when newer", async () => {
    await firmware.publish({ deviceModel: MODEL, version: vOld, sha256: "a".repeat(64), size: 1000 });
    await firmware.publish({ deviceModel: MODEL, version: vNew, sha256: "b".repeat(64), size: 2000 });

    const active = await firmware.getActiveStable(MODEL);
    expect(active?.version).toBe(vNew);
    expect(active?.objectKey).toBe(`firmware/${MODEL}/${vNew}/firmware.bin`);

    const none = await firmware.check(MODEL, vNew);
    expect(none.available).toBe(false);

    const offer = await firmware.check(MODEL, `${major}.${minor}.0`);
    expect(offer.available).toBe(true);
    if (!offer.available) throw new Error("expected offer");
    expect(offer.version).toBe(vNew);
    expect(offer.url).toMatch(/^https:\/\/staging\.example\/api\/ota\/bin\?/);
    expect(offer.url).toContain(`deviceModel=${MODEL}`);
    expect(offer.url).toContain(`version=${encodeURIComponent(vNew)}`);
    expect(offer.sha256).toBe("b".repeat(64));
    expect(offer.size).toBe(2000);
  });

  it("offerForClient prefers pendingVersion even for a downgrade", async () => {
    await firmware.publish({ deviceModel: MODEL, version: vHi, sha256: "c".repeat(64), size: 1111 });
    await db.insert(firmwareReleases).values({
      id: `fw_${randomUUID().slice(0, 8)}`,
      deviceModel: MODEL,
      version: vLo,
      channel: "stable",
      sha256: "d".repeat(64),
      size: 999,
      objectKey: `firmware/${MODEL}/${vLo}/firmware.bin`,
      active: false,
    });

    const pending = await firmware.offerForClient(MODEL, vHi, vLo);
    expect(pending.available).toBe(true);
    if (!pending.available) throw new Error("expected pending offer");
    expect(pending.version).toBe(vLo);

    const same = await firmware.offerForClient(MODEL, vLo, vLo);
    expect(same.available).toBe(false);

    const latest = await firmware.offerForClient(MODEL, `${major}.${minor}.0`, null);
    expect(latest.available).toBe(true);
    if (!latest.available) throw new Error("expected latest");
    expect(latest.version).toBe(vHi);
  });

  it("signedDownloadUrl uses http origin when S3_PUBLIC_URL is LAN http", async () => {
    const lan = new FirmwareService(
      db,
      loadEnv({
        BETTER_AUTH_SECRET: "test-only-secret-change-me-32chars!",
        S3_PUBLIC_URL: "http://192.168.1.10:8080/files",
        DATABASE_URL: url!,
      }),
    );
    const urlOut = lan.signedDownloadUrl("stick-s3", "0.3.97");
    expect(urlOut.startsWith("http://192.168.1.10:8080/api/ota/bin?")).toBe(true);
  });

  describe("multi-device isolation", () => {
    it("same semver can be published for two models, each with its own object key", async () => {
      await firmware.publish({ deviceModel: MODEL, version: vShared, sha256: "1".repeat(64), size: 3000 });
      await firmware.publish({ deviceModel: OTHER, version: vShared, sha256: "2".repeat(64), size: 4000 });

      const mine = await firmware.getByVersion(MODEL, vShared);
      const other = await firmware.getByVersion(OTHER, vShared);
      expect(mine?.sha256).toBe("1".repeat(64));
      expect(other?.sha256).toBe("2".repeat(64));
      expect(mine?.objectKey).toBe(`firmware/${MODEL}/${vShared}/firmware.bin`);
      expect(other?.objectKey).toBe(`firmware/${OTHER}/${vShared}/firmware.bin`);
    });

    it("publishing one model never deactivates another model's active release", async () => {
      expect((await firmware.getActiveStable(MODEL))?.version).toBe(vShared);
      expect((await firmware.getActiveStable(OTHER))?.version).toBe(vShared);

      await firmware.publish({
        deviceModel: OTHER,
        version: vOtherOnly,
        sha256: "3".repeat(64),
        size: 5000,
      });

      expect((await firmware.getActiveStable(OTHER))?.version).toBe(vOtherOnly);
      // MODEL untouched even though the other board shipped something newer.
      const mineActive = await firmware.getActiveStable(MODEL);
      expect(mineActive?.version).toBe(vShared);
      expect(mineActive?.active).toBe(true);
    });

    it("check/offerForClient only ever return the caller's model", async () => {
      const mineOffer = await firmware.check(MODEL, vShared);
      expect(mineOffer.available).toBe(false); // newer vOtherOnly belongs to the other board

      const otherOffer = await firmware.check(OTHER, vShared);
      expect(otherOffer.available).toBe(true);
      if (!otherOffer.available) throw new Error("expected other offer");
      expect(otherOffer.version).toBe(vOtherOnly);
      expect(otherOffer.sha256).toBe("3".repeat(64));
      expect(otherOffer.url).toContain(`deviceModel=${OTHER}`);
    });

    it("a queued pending version that only exists for another model is ignored", async () => {
      // MODEL has no vOtherOnly — must fall back to MODEL's active stable, never the other bin.
      const offer = await firmware.offerForClient(MODEL, `${major}.${minor}.0`, vOtherOnly);
      expect(offer.available).toBe(true);
      if (!offer.available) throw new Error("expected fallback offer");
      expect(offer.version).toBe(vShared);
      expect(offer.sha256).toBe("1".repeat(64));
      expect(offer.url).toContain(`deviceModel=${MODEL}`);

      expect((await firmware.offerVersion(MODEL, vOtherOnly)).available).toBe(false);
    });

    it("signed URL binds model: one board's signature cannot be replayed for another", async () => {
      const offer = await firmware.offerVersion(MODEL, vShared);
      if (!offer.available) throw new Error("expected offer");
      const q = new URL(offer.url).searchParams;
      const base = {
        secret: firmware.otaSecret(),
        version: q.get("version")!,
        exp: Number(q.get("exp")),
        sig: q.get("sig")!,
      };
      expect(verifyOtaDownload({ ...base, deviceModel: MODEL })).toBe(true);
      expect(verifyOtaDownload({ ...base, deviceModel: OTHER })).toBe(false);
      expect(verifyOtaDownload(base)).toBe(false);
    });

    it("listStable is scoped per model", async () => {
      const otherVersions = (await firmware.listStable(OTHER, 50)).map((r) => r.version);
      expect(otherVersions).toContain(vOtherOnly);
      expect(otherVersions).not.toContain(vHi);
      const mineVersions = (await firmware.listStable(MODEL, 200)).map((r) => r.version);
      expect(mineVersions).not.toContain(vOtherOnly);
    });

    it("legacy/blank model reads resolve to stick-s3", async () => {
      const blank = await firmware.getActiveStable("");
      const stick = await firmware.getActiveStable("stick-s3");
      expect(blank?.id ?? null).toBe(stick?.id ?? null);
      expect(blank?.deviceModel ?? "stick-s3").toBe("stick-s3");
    });

    it("publish rejects malformed model slugs", async () => {
      await expect(
        firmware.publish({ deviceModel: "../evil", version: "1.0.0", sha256: "e".repeat(64), size: 1 }),
      ).rejects.toThrow();
    });
  });
});
