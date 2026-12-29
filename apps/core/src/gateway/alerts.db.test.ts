import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { accounts, clients, deviceProfiles, privateAlerts } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { configureDevice } from "../services/devicePrivacy.js";
import { integrationDbUrl, startTestCore } from "../test/harness.js";
import { FakeWsClient, silencePcm } from "../test/wsClient.js";
import { mockLlm, mockStt, mockTts } from "../voice/adapters/mock.js";

it.runIf(Boolean(integrationDbUrl()))("keeps alerts on the right Stick, meters edits and delivers at zero turns", async () => {
  const core = await startTestCore({ NODE_ENV: "development", DEPLOY_MODE: "hosted",
    ALLOW_HOSTED_DEV: "1", INDEPENDENT_VOICE: "1", ALLOW_DEV_LOGIN: "1" });
  const { db, sql } = createDb(integrationDbUrl()!);
  const registry = new ClientRegistry(db);
  const email = randomUUID() + "@example.test";
  const edge = { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" };
  const sockets: FakeWsClient[] = [];
  const stt = vi.spyOn(mockStt, "transcribe");
  const llm = vi.spyOn(mockLlm, "complete");
  const tts = vi.spyOn(mockTts, "synthesize");
  try {
    const { account } = await new AccountService(db, registry).ensureAccount(email);
    await db.update(accounts).set({
      ageAttestedAt: new Date(), ageAttestationVersion: AGE_ATTESTATION_VERSION, legalAcceptedAt: new Date(),
      cloudAiConsentedAt: new Date(), billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: new Date(), paidUntil: new Date(Date.now() + 30 * 86400000),
    }).where(eq(accounts.id, account.id));
    async function connect() {
      const hardwareId = randomUUID();
      const { clientId, token } = await registry.completeStickPair(account.id, { hardwareId });
      await configureDevice(db, core.hub, account.id, clientId, {
        mode: "independent", characterId: "cat_en_gb_male", tone: "kind", timeZone: "Europe/Warsaw",
      });
      const [profile] = await db.update(deviceProfiles).set({ consentedAt: new Date() })
        .where(eq(deviceProfiles.clientId, clientId)).returning();
      const stick = new FakeWsClient(core.wsUrl, edge);
      sockets.push(stick);
      await stick.ready();
      stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: token });
      const welcome = await stick.waitFor(m => m.type === "session.welcome");
      expect(welcome.buddy).toMatchObject({ quietHours: { tz: "Europe/Warsaw" } });
      return { stick, clientId, profile, hardwareId };
    }
    const { stick, clientId, profile, hardwareId } = await connect();
    const sibling = await connect();
    const rows = () => db.select().from(privateAlerts).where(eq(privateAlerts.profileId, profile.id));
    const used = async () => (await registry.get(account.id, clientId))?.monthlyUsed;
    async function say(text: string, blocked?: string) {
      const mark = stick.messages.length;
      stt.mockResolvedValueOnce(text);
      stick.send({ type: "ptt.start" });
      stick.sendBin(silencePcm(500));
      stick.send({ type: "ptt.end" });
      const end = await stick.waitFor(m => stick.messages.indexOf(m) >= mark && (m.type === "error" || m.state === "idle"));
      if (blocked) expect(end.code).toBe(blocked);
      else expect(end.type).toBe("face.state");
    }
    tts.mockRejectedValueOnce(new Error("simulated"));
    await say("Set an alarm in 10 minutes", "turn_failed");
    expect(await used()).toBe(0);
    expect(await rows()).toHaveLength(0);
    await say("Remind me in 10 minutes to water the orchids");
    const [first] = await rows();
    expect(first.note).toBe("water the orchids");
    await say("Move my reminder to 9:45 AM");
    expect((await rows())[0].dueAt).not.toEqual(first.dueAt);
    await say("Set an alarm in 5 minutes");
    expect(await rows()).toHaveLength(2);
    expect(await used()).toBe(3);
    const api = await fetch(core.httpBase + "/api/account/export", { headers: { ...edge, "x-yapbuddy-token": email } });
    expect(api.status).toBe(200);
    expect(await api.text()).not.toContain("orchids");
    await db.update(clients).set({ monthlyLimit: 3 }).where(eq(clients.id, clientId));
    await say("Set an alarm in 2 minutes", "device_limit");
    await say("Move my reminder to 3:00 pm", "device_limit");
    await say("Cancel my alarm", "device_limit");
    expect(await rows()).toHaveLength(2);
    const due = new Date();
    await db.update(privateAlerts).set({ dueAt: due, nextAttemptAt: due }).where(eq(privateAlerts.id, first.id));
    const before = tts.mock.calls.length;
    await core.pollAlerts(due); // Stick still playing a reply
    expect(tts.mock.calls).toHaveLength(before);
    const tick = new Date(+due + 15000);
    const live = core.hub.connectionsForAccount(account.id).find(s => s.clientId === clientId)!;
    const last = live.lastSeenAt;
    live.lastSeenAt = +tick - 360000;
    await core.pollAlerts(tick);
    expect(tts.mock.calls).toHaveLength(before);
    live.lastSeenAt = last;
    await Promise.all([core.pollAlerts(tick), core.pollAlerts(tick)]);
    await core.pollAlerts(new Date(+tick + 1000));
    expect(tts.mock.calls).toHaveLength(before + 1);
    expect(tts.mock.calls.at(-1)?.[0]).toContain("You have a reminder");
    expect(tts.mock.calls.at(-1)?.[0]).not.toContain("orchids");
    tts.mockRejectedValueOnce(new Error("simulated"));
    await say("Read my reminder", "turn_failed");
    expect(await rows()).toHaveLength(2);
    await say("Read my reminder");
    expect(tts.mock.calls.at(-1)?.[0]).toContain("orchids");
    expect(await rows()).toHaveLength(1);
    await db.update(accounts).set({ turnsUsedPeriod: 650 }).where(eq(accounts.id, account.id));
    await db.update(privateAlerts).set({ dueAt: due, nextAttemptAt: due }).where(eq(privateAlerts.profileId, profile.id));
    await core.pollAlerts(tick);
    expect(tts.mock.calls.at(-1)?.[0]).toContain("alarm is going off");
    await say("Dismiss alarm");
    expect(await rows()).toHaveLength(0);
    expect(await used()).toBe(3);
    for (const kind of ["alarm", "reminder"] as const) {
      const dueAt = new Date(+tick - (kind === "alarm" ? 11 : 1500) * 60000);
      await db.insert(privateAlerts).values({ id: randomUUID(), profileId: profile.id, kind, dueAt, nextAttemptAt: dueAt });
    }
    await core.pollAlerts(tick);
    expect(await rows()).toHaveLength(0);
    expect(llm).not.toHaveBeenCalled();
    expect(sibling.stick.binaries).toHaveLength(0);
    const [after] = await db.select().from(deviceProfiles).where(eq(deviceProfiles.id, profile.id));
    expect(after.history).toEqual([]);
    await db.insert(privateAlerts).values({ id: randomUUID(), profileId: profile.id, kind: "alarm", dueAt: tick, nextAttemptAt: tick });
    await registry.revoke(account.id, clientId);
    await registry.completeStickPair(account.id, { hardwareId });
    expect(await rows()).toHaveLength(0);
  } finally {
    vi.restoreAllMocks();
    for (const socket of sockets) socket.close();
    await core.stop();
    await sql.end({ timeout: 5 });
  }
}, 20000);
