import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { accounts, clients, deviceProfiles, firmwareReleases, memoryTurns } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { configureDevice } from "../services/devicePrivacy.js";
import { integrationDbUrl, startTestCore } from "../test/harness.js";
import { FakeWsClient } from "../test/wsClient.js";
import { SessionHub } from "./sessions.js";
import { mockTts } from "../voice/adapters/mock.js";

it.runIf(Boolean(integrationDbUrl()))("updates only the independent Stick silently, including queued and low-battery retries", async () => {
  const core = await startTestCore({ NODE_ENV: "development", DEPLOY_MODE: "hosted",
    ALLOW_HOSTED_DEV: "1", INDEPENDENT_VOICE: "1", ALLOW_DEV_LOGIN: "1" });
  const { db, sql } = createDb(integrationDbUrl()!);
  const registry = new ClientRegistry(db);
  const service = new AccountService(db, registry);
  const email = randomUUID() + "@example.test";
  const model = "private-" + randomUUID().slice(0, 8);
  const sockets: FakeWsClient[] = [];
  const tts = vi.spyOn(mockTts, "synthesize");
  try {
    const { account } = await service.ensureAccount(email);
    await db.update(accounts).set({
      ageAttestedAt: new Date(), ageAttestationVersion: AGE_ATTESTATION_VERSION, legalAcceptedAt: new Date(),
      cloudAiConsentedAt: new Date(), billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: new Date(), paidUntil: new Date(Date.now() + 30 * 86400000),
    }).where(eq(accounts.id, account.id));
    for (const version of ["1.0.1", "1.0.2"]) {
      await core.firmware.publish({ version, deviceModel: model, size: 5000,
        sha256: "b".repeat(64), ed25519Sig: "fixture-signature" });
    }
    async function pair() {
      const device = await registry.completeStickPair(account.id, { hardwareId: randomUUID() });
      await configureDevice(db, core.hub, account.id, device.clientId, {
        mode: "independent", characterId: "cat_en_gb_male", tone: "kind",
      });
      await db.update(deviceProfiles).set({ consentedAt: new Date() })
        .where(eq(deviceProfiles.clientId, device.clientId));
      return device;
    }
    async function connect(token: string, firmwareVersion = "1.0.0") {
      const stick = new FakeWsClient(core.wsUrl, { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" });
      sockets.push(stick);
      await stick.ready();
      stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION, locale: "en",
        authToken: token, deviceModel: model, firmwareVersion });
      expect((await stick.waitFor(m => m.type === "session.welcome")).capabilities)
        .toMatchObject({ ota: true, plugins: false });
      return stick;
    }
    const sibling = await connect((await pair()).token);
    const { clientId, token } = await pair();
    const row = () => registry.get(account.id, clientId);
    await db.update(clients).set({ lastBatteryPct: 12, monthlyLimit: 1, monthlyUsed: 1 })
      .where(eq(clients.id, clientId));
    await registry.setPendingOta(account.id, clientId, true, "1.0.1");
    const stick = await connect(token);
    // A rejected text request acts as a barrier in the serialized WS message queue.
    async function flush(socket: FakeWsClient) {
      const mark = socket.messages.length;
      socket.send({ type: "ask.text", text: "blocked" });
      await socket.waitFor(m => socket.messages.indexOf(m) >= mark && m.code === "independent_restricted");
    }
    const offers = (socket: FakeWsClient) => socket.messages.filter(m => m.type === "firmware.offer");
    const check = { type: "firmware.check", deviceModel: model, currentVersion: "1.0.0" };
    stick.send(check);
    stick.send({ type: "firmware.result", ok: true, version: "1.0.1" });
    await flush(stick);
    expect(offers(stick)).toHaveLength(0);
    expect(await row()).toMatchObject({ pendingOta: true, firmwareVersion: "1.0.0" });
    stick.send({ type: "client.heartbeat", batteryPct: 25 });
    stick.send(check);
    stick.send({ type: "firmware.progress", percent: 12 });
    stick.send({ type: "firmware.result", ok: true, version: "1.0.2" });
    await flush(stick);
    expect(offers(stick)).toHaveLength(1);
    expect(offers(stick)[0]).toMatchObject({ version: "1.0.1", sig: "fixture-signature", sha256: "b".repeat(64) });
    expect(await row()).toMatchObject({ pendingOtaVersion: "1.0.1", firmwareVersion: "1.0.0" });
    await registry.setPendingOta(account.id, clientId, true, "1.0.2");
    stick.send({ type: "firmware.result", ok: true, version: "1.0.1" });
    await flush(stick);
    expect(await row()).toMatchObject({ pendingOtaVersion: "1.0.2", firmwareVersion: "1.0.1", otaSuccessPending: false });
    stick.close();
    await stick.closed;
    const again = await connect(token, "1.0.1");
    expect(await again.waitFor(m => m.type === "firmware.offer")).toMatchObject({ version: "1.0.2" });
    again.send({ type: "firmware.result", ok: false, error: "http_-1" });
    await flush(again);
    expect(await row()).toMatchObject({ pendingOta: false, firmwareVersion: "1.0.1" });
    again.send({ ...check, deviceModel: "wrong-board", currentVersion: "1.0.1" });
    await flush(again);
    expect(offers(again)).toHaveLength(1);
    again.send({ ...check, currentVersion: "1.0.1" });
    again.send({ type: "firmware.result", ok: true, version: "1.0.2" });
    again.send({ ...check, currentVersion: "1.0.2" });
    await flush(again);
    expect(offers(again)).toHaveLength(2);
    expect(await row()).toMatchObject({ firmwareVersion: "1.0.2", monthlyUsed: 1, otaSuccessPending: false });
    expect(offers(sibling)).toHaveLength(0);
    expect(tts).not.toHaveBeenCalled();
    expect(sockets.flatMap(s => s.binaries)).toHaveLength(0);
    expect(await db.select().from(memoryTurns).where(eq(memoryTurns.accountId, account.id))).toHaveLength(0);
    const [profile] = await db.select().from(deviceProfiles).where(eq(deviceProfiles.clientId, clientId));
    expect(profile.history).toEqual([]);
    // A different Core instance switches this device to shared. Its hub cannot
    // immediately close our local socket, so the next check must revalidate it.
    await configureDevice(db, new SessionHub(), account.id, clientId, { mode: "shared", confirmErase: true });
    again.send(check);
    await again.closed;
    expect(offers(again)).toHaveLength(2);
    expect((await row())?.firmwareVersion).toBe("1.0.2");
  } finally {
    vi.restoreAllMocks();
    sockets.forEach(s => s.close());
    await core.stop();
    await db.delete(firmwareReleases).where(eq(firmwareReleases.deviceModel, model));
    await service.deleteByEmail(email);
    await sql.end({ timeout: 5 });
  }
}, 20000);
