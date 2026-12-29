import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { accounts, buddies, deviceProfiles, memoryTurns } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { queueAgentSpeak, takePendingAgentSpeak } from "../services/agentSpeakQueue.js";
import { ClientRegistry } from "../services/clients.js";
import { DeviceIntentsService } from "../services/deviceIntents.js";
import { integrationDbUrl, startTestCore } from "../test/harness.js";
import { FakeWsClient, silencePcm } from "../test/wsClient.js";
import { mockLlm, mockStt, mockTts } from "../voice/adapters/mock.js";

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

it.runIf(Boolean(integrationDbUrl()))("invalidates active turns and queued speech across two Core servers", async () => {
  const env = { NODE_ENV: "development", DEPLOY_MODE: "hosted", ALLOW_HOSTED_DEV: "1",
    INDEPENDENT_VOICE: "1", ALLOW_DEV_LOGIN: "1" } as const;
  const gateway = await startTestCore(env);
  const owner = await startTestCore(env);
  const { db, sql } = createDb(integrationDbUrl()!);
  const registry = new ClientRegistry(db);
  const service = new AccountService(db, registry);
  const queue = new DeviceIntentsService(db);
  const email = randomUUID() + "@example.test";
  const edge = { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" };
  const sockets: FakeWsClient[] = [];
  const pauses: ReturnType<typeof gate>[] = [];
  try {
    const { account, buddy } = await service.ensureAccount(email);
    await db.update(accounts).set({
      ageAttestedAt: new Date(), ageAttestationVersion: AGE_ATTESTATION_VERSION, legalAcceptedAt: new Date(),
      cloudAiConsentedAt: new Date(), billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: new Date(), paidUntil: new Date(Date.now() + 30 * 86400000),
    }).where(eq(accounts.id, account.id));
    await db.update(buddies).set({ onboardingStatus: "skipped" }).where(eq(buddies.id, buddy.id));
    const hardwareId = randomUUID();
    const { clientId, token } = await registry.completeStickPair(account.id, { hardwareId });
    const row = async () => (await registry.get(account.id, clientId))!;
    const headers = { ...edge, "content-type": "application/json", "x-yapbuddy-token": email };
    const api = owner.httpBase + "/api/clients";
    async function switchMode(independent: boolean) {
      const { clients } = await (await fetch(api, { headers })).json();
      const { revision } = clients.find((c: { id: string }) => c.id === clientId).memorySettings;
      const change = independent
        ? { mode: "independent", characterId: "cat_en_gb_male", tone: "kind" }
        : { mode: "shared", confirmErase: true };
      const res = await fetch(api + "/" + clientId + "/memory", {
        method: "PATCH", headers, body: JSON.stringify({ ...change, revision }),
      });
      expect(res.status).toBe(200);
    }
    async function connect(authToken = token) {
      const stick = new FakeWsClient(gateway.wsUrl, edge);
      sockets.push(stick);
      await stick.ready();
      stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION,
        locale: "en", authToken });
      await stick.waitFor(m => m.type === "session.welcome");
      return stick;
    }
    const initial = (await row()).privacyEpoch;
    const llm = vi.spyOn(mockLlm, "complete");
    const stt = vi.spyOn(mockStt, "transcribe");
    for (const independent of [false, true]) {
      if (independent) {
        await queueAgentSpeak(db, buddy.id, "shared job complete");
        await db.update(deviceProfiles).set({ consentedAt: new Date() })
          .where(eq(deviceProfiles.clientId, clientId));
      }
      const stick = await connect();
      const live = gateway.hub.connectionsForAccount(account.id)[0];
      const pause = gate();
      pauses.push(pause);
      llm.mockImplementationOnce(async () => {
        await pause.wait;
        return { kind: "text", text: "delayed reply" };
      });
      stt.mockResolvedValueOnce("Tell me a story about a weeping willow");
      stick.send({ type: "ptt.start" });
      stick.sendBin(silencePcm(500));
      stick.send({ type: "ptt.end" });
      await vi.waitFor(() => expect(llm).toHaveBeenCalledTimes(independent ? 2 : 1));
      await switchMode(!independent);
      await stick.closed;
      expect(gateway.hub.connectionsForAccount(account.id)).toHaveLength(0);
      pause.release();
      await vi.waitFor(() => expect(live.turnInProgress).toBe(false));
      expect(stick.binaries).toHaveLength(0);
      if (independent) {
        const claimed = await Promise.all([takePendingAgentSpeak(db, account.id), takePendingAgentSpeak(db, account.id)]);
        expect(claimed.sort()).toEqual(["", "shared job complete"]);
      }
      expect(JSON.stringify(stick.messages)).not.toContain("delayed reply");
      expect((await row()).monthlyUsed).toBe(0);
      expect(await db.select().from(memoryTurns).where(eq(memoryTurns.accountId, account.id))).toHaveLength(0);
    }
    // Stop a stream between chunks. The first packet has already left Core.
    const stream = gate();
    pauses.push(stream);
    const streaming = await connect();
    const session = gateway.hub.connectionsForAccount(account.id)[0];
    vi.spyOn(mockTts, "synthesizeStream").mockImplementationOnce(async function* () {
      yield Buffer.alloc(1600);
      await stream.wait;
      yield Buffer.alloc(1600);
    });
    streaming.send({ type: "ptt.start" });
    streaming.sendBin(silencePcm(500));
    streaming.send({ type: "ptt.end" });
    await streaming.waitBinary(1600);
    await switchMode(true);
    await streaming.closed;
    stream.release();
    await vi.waitFor(() => expect(session.turnInProgress).toBe(false));
    expect(streaming.assembledWav()).toHaveLength(1600);
    expect((await row()).monthlyUsed).toBe(0);
    expect(await db.select().from(memoryTurns).where(eq(memoryTurns.accountId, account.id))).toHaveLength(0);
    await switchMode(false);
    // The mode is shared again, but the original request is obsolete.
    expect(await queue.enqueue(account.id, clientId, "speak", { lines: ["old"] }, initial)).toBeNull();
    const epoch = (await row()).privacyEpoch;
    await queue.enqueue(account.id, clientId, "speak", { lines: ["queued line", "second line"] }, epoch);
    await queue.enqueue(account.id, clientId, "nudge", {}, epoch);
    const pause = gate();
    pauses.push(pause);
    const synthesize = mockTts.synthesize;
    const tts = vi.spyOn(mockTts, "synthesize").mockImplementationOnce(async (...args) => {
      await pause.wait;
      return synthesize(...args);
    });
    const draining = await connect();
    await vi.waitFor(() => expect(tts.mock.calls[0]?.[0]).toContain("queued line"));
    await switchMode(true);
    await draining.closed;
    pause.release();
    expect(await queue.listPending(clientId)).toHaveLength(0);
    expect(await queue.enqueue(account.id, clientId, "nudge", { text: "private" }, (await row()).privacyEpoch)).toBeNull();
    await switchMode(false);
    expect(draining.binaries).toHaveLength(0);
    expect(tts).toHaveBeenCalledTimes(1);
    await queue.enqueue(account.id, clientId, "nudge", { text: "previous pairing" }, (await row()).privacyEpoch);
    await registry.revoke(account.id, clientId);
    const repaired = await registry.completeStickPair(account.id, { hardwareId });
    expect(await queue.listPending(clientId)).toHaveLength(0);
    const revoked = await connect(repaired.token);
    const response = await fetch(api + "/" + clientId + "/revoke", { method: "POST", headers });
    expect(response.status).toBe(200);
    await revoked.closed;
    expect(revoked.messages.filter(m => m.type === "client.revoke")).toHaveLength(1);
    expect(gateway.hub.connectionsForAccount(account.id)).toHaveLength(0);
  } finally {
    pauses.forEach(p => p.release());
    sockets.forEach(s => s.close());
    vi.restoreAllMocks();
    await Promise.all([owner.stop(), gateway.stop()]);
    await service.deleteByEmail(email);
    await sql.end({ timeout: 5 });
  }
}, 20000);
