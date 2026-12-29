import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { clients, firmwareReleases } from "../db/schema.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { integrationDbUrl, startTestCore, testPairingCode, type TestCore } from "../test/harness.js";
import { FakeWsClient } from "../test/wsClient.js";

const hasDb = Boolean(integrationDbUrl());
const ADMIN = "ota-multidevice-admin-secret";
/** Synthetic second board — never shipped, only proves routing. Unique per run so parallel DB tests can't touch it. */
const OTHER = `e2e-board-${Date.now() % 1_000_000}`;

/**
 * End-to-end proof that OTA is routed by hardware model: two boards with active releases,
 * fake Sticks of each model (plus a legacy Stick that sends no model) only ever see their own bin.
 */
describe.runIf(hasDb)("multi-device OTA routing (fake Sticks)", () => {
  let core: TestCore;
  const stamp = Date.now();
  const emails = {
    s3: `ota-md-s3-${stamp}@localhost`,
    other: `ota-md-other-${stamp}@localhost`,
    legacy: `ota-md-legacy-${stamp}@localhost`,
  };
  const major = 70 + (stamp % 9);
  const minor = stamp % 1000;
  const vStick = `${major}.${minor}.10`;
  /** Newer than vStick, published only for the other board. */
  const vOther = `${major}.${minor}.50`;
  const fwOld = `${major}.${minor}.1`;

  const { db, sql } = createDb(integrationDbUrl() ?? "postgres://x/y");
  /** Real desk release(s) we deactivate by publishing a test stick-s3 build — re-activated afterwards. */
  let prevStickActive: string[] = [];

  beforeAll(async () => {
    core = await startTestCore({ ADMIN_API_SECRET: ADMIN });
    prevStickActive = (
      await db
        .select({ id: firmwareReleases.id })
        .from(firmwareReleases)
        .where(and(eq(firmwareReleases.deviceModel, "stick-s3"), eq(firmwareReleases.active, true)))
    ).map((r) => r.id);
    await core.firmware.publish({
      deviceModel: "stick-s3",
      version: vStick,
      sha256: "a".repeat(64),
      size: 1000,
    });
    await core.firmware.publish({
      deviceModel: OTHER,
      version: vOther,
      sha256: "b".repeat(64),
      size: 2000,
    });
  }, 60_000);

  afterAll(async () => {
    delete process.env.ADMIN_API_SECRET;
    try {
      await db.delete(firmwareReleases).where(inArray(firmwareReleases.version, [vStick, vOther]));
      if (prevStickActive.length) {
        await db
          .update(firmwareReleases)
          .set({ active: true })
          .where(inArray(firmwareReleases.id, prevStickActive));
      }
      const svc = new AccountService(db, new ClientRegistry(db));
      for (const e of Object.values(emails)) await svc.deleteByEmail(e);
    } catch {
      /* best-effort */
    }
    await sql.end({ timeout: 5 });
    await core?.stop();
  });

  async function pairStick(who: string, deviceModel?: string) {
    const code = testPairingCode();
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    stick.send({ type: "pair.offer", code });
    await stick.waitFor(m => m.type === "pair.offer.ready");
    await fetch(`${core.httpBase}/api/clients/claim-code`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yapbuddy-token": who },
      body: JSON.stringify({ code }),
    });
    stick.send({ type: "pair.start", code });
    const success = await stick.waitFor((m) => m.type === "pair.success");
    stick.send({
      type: "session.hello",
      kind: "stick",
      protocolVersion: PROTOCOL_VERSION,
      locale: "en",
      firmwareVersion: fwOld,
      ...(deviceModel ? { deviceModel } : {}),
      authToken: success.deviceToken,
    });
    await stick.waitFor((m) => m.type === "session.welcome");
    return { stick, clientId: success.clientId as string };
  }

  /** Other DB suites may publish stick-s3 concurrently — assert "a stick-s3 bin, never the other board's". */
  async function expectStickS3Offer(offer: Record<string, unknown>) {
    expect(String(offer.url)).toContain("deviceModel=stick-s3");
    expect(String(offer.url)).not.toContain(OTHER);
    expect(offer.version).not.toBe(vOther);
    expect(offer.sha256).not.toBe("b".repeat(64));
    const row = await core.firmware.getByVersion("stick-s3", String(offer.version));
    expect(row?.sha256).toBe(offer.sha256);
  }

  async function checkOffer(stick: FakeWsClient, deviceModel?: string) {
    stick.send({
      type: "firmware.check",
      currentVersion: fwOld,
      ...(deviceModel ? { deviceModel } : {}),
    });
    return stick.waitFor((m) => m.type === "firmware.offer" && m.available === true, 25_000);
  }

  const deviceModelOf = async (clientId: string) =>
    (await db.select().from(clients).where(eq(clients.id, clientId)))[0]?.deviceModel ?? null;

  let s3: Awaited<ReturnType<typeof pairStick>>;
  let other: Awaited<ReturnType<typeof pairStick>>;
  let legacy: Awaited<ReturnType<typeof pairStick>>;

  it("persists deviceModel from session.hello (legacy Stick stays null)", async () => {
    s3 = await pairStick(emails.s3, "stick-s3");
    other = await pairStick(emails.other, OTHER);
    legacy = await pairStick(emails.legacy);
    expect(await deviceModelOf(s3.clientId)).toBe("stick-s3");
    expect(await deviceModelOf(other.clientId)).toBe(OTHER);
    expect(await deviceModelOf(legacy.clientId)).toBeNull();
  }, 30_000);

  it("stick-s3 is offered only the stick-s3 bin even though the other board has a newer release", async () => {
    await expectStickS3Offer(await checkOffer(s3.stick, "stick-s3"));
  }, 30_000);

  it("the other board is offered only its own bin", async () => {
    const offer = await checkOffer(other.stick, OTHER);
    expect(offer.version).toBe(vOther);
    expect(offer.sha256).toBe("b".repeat(64));
    expect(String(offer.url)).toContain(`deviceModel=${OTHER}`);
  }, 30_000);

  it("a legacy Stick that sends no deviceModel gets the stick-s3 bin", async () => {
    await expectStickS3Offer(await checkOffer(legacy.stick));
  }, 30_000);

  it("an unpaired Stick is answered both with and without an update, so it can show its pair code", async () => {
    const stick = new FakeWsClient(core.wsUrl);
    await stick.ready();
    const answer = async (currentVersion: string) => {
      stick.messages.length = 0;
      stick.send({ type: "firmware.check", currentVersion, deviceModel: OTHER });
      return stick.waitFor((m) => m.type === "firmware.offer", 10_000);
    };
    expect(await answer(fwOld)).toMatchObject({ available: true, version: vOther });
    expect(await answer(vOther)).toMatchObject({ available: false });
    stick.close();
  }, 30_000);

  it("GET /api/ota/bin refuses a stick-s3 signature replayed for the other board", async () => {
    const offer = s3.stick.messages.find(
      (m) => m.type === "firmware.offer" && m.available === true,
    );
    const signed = new URL(String(offer!.url));
    const local = new URL(`${core.httpBase}/api/ota/bin`);
    local.search = signed.search;
    // Genuine URL passes auth (may still 502 if MinIO lacks the test object).
    expect((await fetch(local)).status).not.toBe(403);

    const tampered = new URL(local);
    tampered.searchParams.set("deviceModel", OTHER);
    expect((await fetch(tampered)).status).toBe(403);

    const stripped = new URL(local);
    stripped.searchParams.delete("deviceModel");
    expect((await fetch(stripped)).status).toBe(403);
  });

  it("push-ota of a version that only exists for another board is refused", async () => {
    const res = await fetch(`${core.httpBase}/api/clients/${s3.clientId}/push-ota`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yapbuddy-token": emails.s3 },
      body: JSON.stringify({ version: vOther }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error?: string; deviceModel?: string };
    expect(body.error).toBe("unknown_version");
    expect(body.deviceModel).toBe("stick-s3");
  });

  it("/api/clients reports each Stick's model and per-model firmware lists", async () => {
    const res = await fetch(`${core.httpBase}/api/clients`, {
      headers: { "x-yapbuddy-token": emails.other },
    });
    const body = (await res.json()) as {
      clients: Array<{ id: string; deviceModel: string | null }>;
      firmwareByModel: Record<string, { latestFirmware: { version: string } | null }>;
    };
    expect(body.clients.find((c) => c.id === other.clientId)?.deviceModel).toBe(OTHER);
    expect(body.firmwareByModel[OTHER]?.latestFirmware?.version).toBe(vOther);
    expect(body.firmwareByModel["stick-s3"]).toBeDefined();
    expect(body.firmwareByModel["stick-s3"]?.latestFirmware?.version).not.toBe(vOther);
  });

  it("GET /api/admin/sticks reports each Stick's model (legacy → stick-s3)", async () => {
    const res = await fetch(`${core.httpBase}/api/admin/sticks?includeTest=1`, {
      headers: { "x-yapbuddy-admin-secret": ADMIN },
    });
    expect(res.status).toBe(200);
    const { sticks } = (await res.json()) as { sticks: Array<{ id: string; deviceModel: string }> };
    const modelOf = (id: string) => sticks.find((s) => s.id === id)?.deviceModel;
    expect(modelOf(s3.clientId)).toBe("stick-s3");
    expect(modelOf(other.clientId)).toBe(OTHER);
    expect(modelOf(legacy.clientId)).toBe("stick-s3");
  });

  it("admin fleet push filtered by model only touches that model's Sticks", async () => {
    const res = await fetch(`${core.httpBase}/api/admin/ota/push`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yapbuddy-admin-secret": ADMIN },
      body: JSON.stringify({ deviceModel: OTHER, version: vOther }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      results: Array<{ clientId: string; deviceModel: string; ok: boolean; version?: string }>;
    };
    expect(body.results.every((r) => r.deviceModel === OTHER)).toBe(true);
    const mine = body.results.find((r) => r.clientId === other.clientId);
    expect(mine?.ok).toBe(true);
    expect(mine?.version).toBe(vOther);
    expect(body.results.some((r) => r.clientId === s3.clientId)).toBe(false);
    expect(body.results.some((r) => r.clientId === legacy.clientId)).toBe(false);

    const bad = await fetch(`${core.httpBase}/api/admin/ota/push`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-yapbuddy-admin-secret": ADMIN },
      body: JSON.stringify({ deviceModel: "../x" }),
    });
    expect(bad.status).toBe(400);

    for (const s of [s3, other, legacy]) s.stick.close();
  }, 30_000);
});

describe.runIf(!hasDb)("multi-device OTA routing (skipped)", () => {
  it("skips without DATABASE_URL", () => {
    expect(hasDb).toBe(false);
  });
});
