import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { speakToAccount } from "../agents/speakToAccount.js";
import { createDb } from "../db/client.js";
import { accounts, buddies, clients, turnReservations } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { assignCharacterById, buddyToPersona, getBuddyForAccount } from "../services/persona.js";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";
import { FakeWsClient, silencePcm } from "../test/wsClient.js";
import { mockLlm, mockTts } from "../voice/adapters/mock.js";

it.runIf(Boolean(integrationDbUrl()))("shares final turns, broadcast charges and proactive limits across servers", async () => {
  const env = { NODE_ENV: "development", DEPLOY_MODE: "hosted", ALLOW_HOSTED_DEV: "1", ALLOW_DEV_LOGIN: "1" } as const;
  const first = await startTestCore(env);
  const second = await startTestCore(env);
  const { db, sql } = createDb(integrationDbUrl()!);
  const registry = new ClientRegistry(db);
  const service = new AccountService(db, registry);
  const email = randomUUID() + "@example.test";
  const sockets: FakeWsClient[] = [];
  let release!: () => void;
  const pause = new Promise<void>(resolve => { release = resolve; });
  try {
    const { account, buddy } = await service.ensureAccount(email);
    const id = account.id;
    const patch = (fields: Partial<typeof accounts.$inferInsert>) =>
      db.update(accounts).set(fields).where(eq(accounts.id, id));
    const usage = async () => (await db.select().from(accounts).where(eq(accounts.id, id)))[0];
    const pending = () => db.select().from(turnReservations).where(eq(turnReservations.accountId, id));
    await patch({
      ageAttestedAt: new Date(), ageAttestationVersion: AGE_ATTESTATION_VERSION, legalAcceptedAt: new Date(),
      cloudAiConsentedAt: new Date(), billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: new Date(), paidUntil: new Date(Date.now() + 30 * 86400000), turnsUsedPeriod: 649,
    });
    await db.update(buddies).set({ onboardingStatus: "skipped", proactivePerDay: 6,
      quietHoursStart: "00:00", quietHoursEnd: "00:00" }).where(eq(buddies.id, buddy.id));
    const a = await registry.completeStickPair(id, { hardwareId: randomUUID() });
    const b = await registry.completeStickPair(id, { hardwareId: randomUUID() });
    const deviceUsed = async (clientId: string) => (await registry.get(id, clientId))!.monthlyUsed;
    async function connect(core: TestCore, token: string) {
      const stick = new FakeWsClient(core.wsUrl, { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" });
      sockets.push(stick);
      await stick.ready();
      stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION,
        locale: "en", authToken: token });
      await stick.waitFor(m => m.type === "session.welcome");
      return stick;
    }
    const left = await connect(first, a.token);
    const right = await connect(second, b.token);
    const broadcast = (core: TestCore) => speakToAccount({
      hub: core.hub, billing: core.billing, voice: core.voice, accountId: id,
      persona: buddyToPersona(buddy), text: "Your job is complete",
    });
    const talk = (socket: FakeWsClient) => {
      socket.send({ type: "ptt.start" });
      socket.sendBin(silencePcm(500));
      socket.send({ type: "ptt.end" });
    };
    const llm = vi.spyOn(mockLlm, "complete").mockImplementationOnce(async () => {
      await pause;
      return { kind: "text", text: "Hello there" };
    });
    talk(left);
    await vi.waitFor(() => expect(llm).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(await pending()).toHaveLength(1);
    talk(right);
    expect(await broadcast(second)).toMatchObject({ ok: false, error: "quota_exhausted" });
    await right.waitFor(m => m.code === "quota_exhausted");
    expect(right.binaries).toHaveLength(0);
    expect((await usage()).turnsUsedPeriod).toBe(649);
    release();
    await left.waitFor(m => m.state === "idle");
    expect(await pending()).toHaveLength(0);
    expect((await usage()).turnsUsedPeriod).toBe(650);
    expect(await deviceUsed(a.clientId)).toBe(1);
    expect(await deviceUsed(b.clientId)).toBe(0);

    // One bonus can escape the daily limit. A failed provider must release it.
    await patch({ turnsUsedDay: 120, bonusTurns: 1 });
    vi.spyOn(mockTts, "synthesize").mockRejectedValueOnce(new Error("provider offline"));
    await expect(broadcast(first)).rejects.toThrow("provider offline");
    expect(await pending()).toHaveLength(0);
    expect((await usage()).bonusTurns).toBe(1);
    const alsoRight = await connect(first, b.token);
    const results = await Promise.all([broadcast(first), broadcast(first)]);
    expect(results.filter(r => r.ok)).toMatchObject([{ sessions: 2 }]);
    await alsoRight.waitBinary();
    expect(await usage()).toMatchObject({ bonusTurns: 0, turnsUsedPeriod: 650, turnsUsedDay: 121 });
    expect(await deviceUsed(a.clientId)).toBe(2);
    expect(await deviceUsed(b.clientId)).toBe(1);

    await patch({ turnsUsedPeriod: 0, turnsUsedDay: 0 });
    await db.update(clients).set({ monthlyLimit: 2 }).where(eq(clients.id, a.clientId));
    const before = left.binaries.length;
    expect(await broadcast(first)).toMatchObject({ sessions: 1, ok: true });
    expect(left.binaries).toHaveLength(before);
    expect(await deviceUsed(a.clientId)).toBe(2);
    expect(await deviceUsed(b.clientId)).toBe(2);

    // Simultaneous deliveries of one scheduled brief share one daily slot.
    const active = (await getBuddyForAccount(db, id))!;
    const candidate = { buddy: active, persona: buddyToPersona(active), sentToday: 0,
      lastUserAt: null, lastProactiveAt: null };
    const sent = await Promise.all([first.proactive.deliverCheckIn(candidate), second.proactive.deliverCheckIn(candidate)]);
    expect(sent.filter(Boolean)).toHaveLength(1);
    expect(left.binaries).toHaveLength(before);
    await assignCharacterById(db, id, active.characterId === "fox_pl_female" ? "cat_en_gb_male" : "fox_pl_female");
    const next = (await getBuddyForAccount(db, id))!;
    expect(await first.proactive.sentTodayFor(next)).toBe(1);
    expect(await first.proactive.claimSend(active, "followup")).toBe(false);
    expect(await first.proactive.claimSend(next, "brief")).toBe(false);
    const claims = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      (i % 2 ? first : second).proactive.claimSend(next, "followup")));
    expect(claims.filter(Boolean)).toHaveLength(5);
    expect(await second.proactive.sentTodayFor(next)).toBe(6);
    // The next UTC day starts fresh. Standard clamps an owner's higher
    // preference to three, and a lower owner preference wins immediately.
    await patch({ billingTier: "standard" });
    const tomorrow = new Date(Date.now() + 86400000);
    const standard = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      (i % 2 ? first : second).proactive.claimSend(next, "followup", tomorrow)));
    expect(standard.filter(Boolean)).toHaveLength(3);
    await db.update(buddies).set({ proactivePerDay: 1 }).where(eq(buddies.id, next.id));
    const later = new Date(+tomorrow + 86400000);
    expect(await first.proactive.claimSend(next, "followup", later)).toBe(true);
    expect(await second.proactive.claimSend(next, "followup", later)).toBe(false);
    expect((await usage()).turnsUsedPeriod).toBe(1);
    expect(await deviceUsed(b.clientId)).toBe(2);
  } finally {
    release();
    vi.restoreAllMocks();
    sockets.forEach(socket => socket.close());
    await Promise.all([first.stop(), second.stop()]);
    await service.deleteByEmail(email);
    await sql.end({ timeout: 5 });
  }
}, 30000);
