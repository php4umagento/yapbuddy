import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { accounts, clients, deviceProfiles } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { configureDevice } from "../services/devicePrivacy.js";
import { integrationDbUrl, startTestCore } from "../test/harness.js";
import { FakeWsClient, silencePcm } from "../test/wsClient.js";
import { mockLlm, mockStt, mockTts } from "../voice/adapters/mock.js";
import { acceptsDisclosure, disclosure } from "./independent.js";

it("only accepts the requested consent phrase in the device language", () => {
  for (const [lang, phrase] of [
    ["en-GB", "I agree."], ["pl", "Zgadzam się!"], ["fr", "Je suis d’accord."],
    ["es-MX", "Acepto."], ["hi", "मैं सहमत हूँ।"],
  ]) {
    expect(acceptsDisclosure(lang, phrase)).toBe(true);
    expect(disclosure(lang).instructions.toLowerCase().replace("’", "'")).toContain(phrase.toLowerCase().replace("’", "'").slice(0, -1));
  }
  for (const text of ["", "yes", "I agree?", "I agree but no", "I don't agree", "acepto"]) {
    expect(acceptsDisclosure("en-GB", text)).toBe(false);
  }
});

it.runIf(Boolean(integrationDbUrl()))("isolates spoken consent, memory, usage and revocation on a private Stick", async () => {
  const core = await startTestCore({
    NODE_ENV: "development", DEPLOY_MODE: "hosted", ALLOW_HOSTED_DEV: "1",
    INDEPENDENT_VOICE: "1", ALLOW_DEV_LOGIN: "1",
  });
  const { db, sql } = createDb(integrationDbUrl()!);
  const registry = new ClientRegistry(db);
  const email = randomUUID() + "@test.local";
  const edge = { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" };
  const stick = new FakeWsClient(core.wsUrl, edge);
  const stt = vi.spyOn(mockStt, "transcribe");
  const llm = vi.spyOn(mockLlm, "complete");
  const tts = vi.spyOn(mockTts, "synthesize");
  try {
    const { account, buddy } = await new AccountService(db, registry).ensureAccount(email);
    const now = new Date();
    await db.update(accounts).set({
      ageAttestedAt: now, ageAttestationVersion: AGE_ATTESTATION_VERSION, legalAcceptedAt: now,
      cloudAiConsentedAt: now, billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: now, paidUntil: new Date(+now + 30 * 86400000),
    }).where(eq(accounts.id, account.id));
    const { clientId, token } = await registry.completeStickPair(account.id, { hardwareId: randomUUID() });
    await configureDevice(db, core.hub, account.id, clientId, {
      mode: "independent", characterId: "cat_en_gb_male", tone: "kind",
    });
    const profile = async () => (await db.select().from(deviceProfiles).where(eq(deviceProfiles.clientId, clientId)))[0];
    const used = async () => (await registry.get(account.id, clientId))?.monthlyUsed;
    await stick.ready();
    stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: token });
    // A pre-recorded response queued before the disclosure must be ignored.
    stick.send({ type: "ptt.start" });
    stick.sendBin(silencePcm(500));
    stick.send({ type: "ptt.end" });
    const welcome = await stick.waitFor(m => m.type === "session.welcome" || m.type === "error");
    expect(welcome).toMatchObject({ type: "session.welcome", buddy: { tone: "kind", buddyId: (await profile()).id },
      capabilities: { plugins: false, billingRequired: true } });
    expect((await profile()).id).not.toBe(buddy.id);
    expect(core.hub.sessionsForAccount(account.id)).toHaveLength(0);
    await stick.waitFor(m => m.type === "audio.stream.end");
    const { notice, instructions } = disclosure("en-GB");
    expect(tts.mock.calls.slice(0, 2).map(([text]) => text)).toEqual([notice, instructions]);
    expect(instructions).toContain("hold the talk button and say: I agree");
    expect(stick.messages.filter(m => m.type === "audio.stream")).toHaveLength(1);
    expect(stick.messages.filter(m => m.type === "caption.line").map(m => m.text).join(" ")).toContain("I agree");
    expect(stt).not.toHaveBeenCalled();
    expect(stick.messages.filter(m => m.type === "caption.line").map(m => m.text).join(" ")).toContain("cloud AI");
    stick.send({ type: "ask.text", text: "I agree" });
    await stick.waitFor(m => m.code === "independent_restricted");
    async function speak(words: string, blocked?: string) {
      const mark = stick.messages.length;
      stt.mockResolvedValueOnce(words);
      stick.send({ type: "ptt.start" });
      stick.sendBin(silencePcm(500));
      stick.send({ type: "ptt.end" });
      const done = await stick.waitFor(m => stick.messages.indexOf(m) >= mark &&
        (m.type === "error" || m.state === "idle"));
      if (blocked) {
        expect(done.code).toBe(blocked);
        return;
      }
      expect(done.type).toBe("face.state");
      expect(stick.messages.slice(mark).some(m => m.type === "audio.stream.end")).toBe(true);
    }
    await speak("No thanks");
    expect((await profile()).consentedAt).toBeNull();
    await speak("I agree.");
    expect((await profile()).consentedAt).toBeInstanceOf(Date);
    expect(llm).not.toHaveBeenCalled();
    expect((await profile()).history).toEqual([]);
    expect(await used()).toBe(0);
    await speak("My favourite tree is a willow");
    expect((await profile()).history).toHaveLength(2);
    await speak("What is my favourite tree?");
    expect(JSON.stringify(llm.mock.calls.at(-1))).toContain("willow");
    expect(llm.mock.calls.at(-1)?.[0].tools).toBeUndefined();
    expect(await used()).toBe(2);
    const agentPairToken = randomUUID();
    await db.update(accounts).set({ agentPairToken }).where(eq(accounts.id, account.id));
    for (const path of ["account/export", "account/memory", "clients", "agents/profile?accountId=" + account.id]) {
      const auth = path.startsWith("agents/") ? { authorization: "Bearer " + agentPairToken } : { "x-yapbuddy-token": email };
      const response = await fetch(core.httpBase + "/api/" + path, { headers: { ...edge, ...auth } });
      expect(response.status, path).toBe(200);
      expect(await response.text(), path).not.toContain("willow");
    }
    for (let i = 0; i < 6; i++) await speak("Another story " + i);
    const recent = (await profile()).history;
    expect(recent).toHaveLength(12);
    expect(JSON.stringify(recent)).not.toContain("willow");
    expect(recent[0].content).toBe("Another story 0");
    expect(await used()).toBe(8);
    const sibling = await registry.completeStickPair(account.id, { hardwareId: randomUUID() });
    await configureDevice(db, core.hub, account.id, sibling.clientId, {
      mode: "independent", characterId: "cat_en_gb_male", tone: "kind",
    });
    await db.update(deviceProfiles).set({ history: recent }).where(eq(deviceProfiles.clientId, sibling.clientId));
    const calls = llm.mock.calls.length;
    await speak("Forget everything");
    expect(tts.mock.calls.at(-1)?.[0]).toContain("confirm deletion");
    expect((await profile()).history).toEqual(recent);
    await speak("Maybe");
    await speak("Confirm deletion");
    expect((await profile()).history).toEqual(recent);
    expect(await used()).toBe(8);

    await db.update(clients).set({ monthlyLimit: 8 }).where(eq(clients.id, clientId));
    await speak("Another story please", "device_limit");
    await speak("Forget the last conversation");
    await speak("Confirm deletion");
    expect((await profile()).history).toEqual(recent.slice(0, -2));
    await db.update(clients).set({ monthlyLimit: null }).where(eq(clients.id, clientId));
    await db.update(accounts).set({ turnsUsedDay: 120 }).where(eq(accounts.id, account.id));
    await speak("Another story please", "quota_daily");
    await speak("Forget about story 1");
    await speak("Confirm deletion");
    const afterTopic = [...recent.slice(0, 2), ...recent.slice(4, -2)];
    expect((await profile()).history).toEqual(afterTopic);
    await db.update(accounts).set({ turnsUsedDay: 8, turnsUsedPeriod: 650 }).where(eq(accounts.id, account.id));
    await speak("Another story please", "quota_exhausted");
    await speak("Forget everything");
    await speak("Cancel");
    expect((await profile()).history).toEqual(afterTopic);
    await speak("Forget everything");
    await db.update(deviceProfiles).set({ history: recent }).where(eq(deviceProfiles.clientId, clientId));
    await speak("Confirm deletion");
    expect((await profile()).history).toEqual(recent);
    await speak("Forget everything");
    await speak("Confirm deletion");
    expect((await profile()).history).toEqual([]);
    expect((await profile()).consentedAt).toBeInstanceOf(Date);
    expect(tts.mock.calls.at(-1)?.[0]).toContain("Deleted");
    expect(await used()).toBe(8);
    const [owner] = await db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(owner).toMatchObject({ turnsUsedDay: 8, turnsUsedPeriod: 650, bonusTurns: 0 });
    expect(llm.mock.calls).toHaveLength(calls);

    const [other] = await db.select().from(deviceProfiles).where(eq(deviceProfiles.clientId, sibling.clientId));
    expect(other.history).toEqual(recent);

    // No transcription exception for a suspended subscription.
    const beforeRevoke = stt.mock.calls.length;
    await db.update(accounts).set({ entitlementActive: false }).where(eq(accounts.id, account.id));
    await speak("Forget everything", "billing_required");
    expect(stt).toHaveBeenCalledTimes(beforeRevoke);
    await db.update(accounts).set({ entitlementActive: true }).where(eq(accounts.id, account.id));
    await registry.revoke(account.id, clientId);
    stick.send({ type: "ptt.start" });
    stick.sendBin(silencePcm(500));
    stick.send({ type: "ptt.end" });
    await stick.closed;
    expect(stt).toHaveBeenCalledTimes(beforeRevoke);
    expect(await profile()).toBeUndefined();
  } finally {
    vi.restoreAllMocks();
    stick.close();
    await core.stop();
    await sql.end({ timeout: 5 });
  }
}, 20000);
