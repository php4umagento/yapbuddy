import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { it, expect } from "vitest";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";
import { createDb } from "../db/client.js";
import { accounts, deviceProfiles } from "../db/schema.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { integrationDbUrl, startTestCore } from "../test/harness.js";
import { FakeWsClient } from "../test/wsClient.js";

it.runIf(Boolean(integrationDbUrl()))("lets only the payer configure a Stick without exposing or implicitly erasing its conversations", async () => {
  const core = await startTestCore({
    NODE_ENV: "development", DEPLOY_MODE: "hosted", ALLOW_HOSTED_DEV: "1",
    INDEPENDENT_VOICE: "1", ALLOW_DEV_LOGIN: "1",
  });
  const { db, sql } = createDb(integrationDbUrl()!);
  const clients = new ClientRegistry(db);
  const email = randomUUID() + "@example.test";
  const edge = { "cf-ipcountry": "PL", "x-yb-geo-edge": "cloudflare" };
  const stick = new FakeWsClient(core.wsUrl, edge);
  try {
    const { account, buddy } = await new AccountService(db, clients).ensureAccount(email);
    const now = new Date();
    await db.update(accounts).set({
      ageAttestedAt: now, legalAcceptedAt: now, cloudAiConsentedAt: now,
      billingTier: "plus", plan: "subscriber", entitlementActive: true,
      paidFrom: now, paidUntil: new Date(+now + 30 * 86400000),
    }).where(eq(accounts.id, account.id));
    const { clientId, token } = await clients.completeStickPair(account.id, { hardwareId: randomUUID() });
    const sibling = await clients.completeStickPair(account.id, { hardwareId: randomUUID() });
    const api = (path: string, method = "GET", body?: object, who = email) =>
      fetch(core.httpBase + "/api/clients" + path, {
        method, body: JSON.stringify(body),
        headers: { ...edge, "content-type": "application/json", "x-yapbuddy-token": who },
      });
    const list = async () => {
      const res = await api("");
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(JSON.stringify(data)).not.toContain("private text");
      return data.clients as Array<{ id: string; memorySettings: { mode: string; revision: string } }>;
    };
    const settings = async () => (await list()).find(c => c.id === clientId)!.memorySettings;
    const patch = (body: object, who?: string) => api("/" + clientId + "/memory", "PATCH", body, who);
    const original = await settings();
    expect(original.mode).toBe("shared");
    const choose = { revision: original.revision, mode: "independent", characterId: "fox_pl_female", tone: "kind", timeZone: "Europe/Warsaw" };
    expect((await patch(choose, randomUUID() + "@example.test")).status).toBe(404);
    expect((await patch(choose)).status).toBe(403);
    await db.update(accounts).set({ ageAttestationVersion: AGE_ATTESTATION_VERSION }).where(eq(accounts.id, account.id));
    expect((await patch({ ...choose, timeZone: "Invalid/Zone" })).status).toBe(400);
    expect((await patch({ ...choose, characterId: "invalid" })).status).toBe(400);
    expect((await patch({ ...choose, history: [] })).status).toBe(400);
    expect((await patch(choose)).status).toBe(200);
    expect((await patch(choose)).status).toBe(409);
    const first = await settings();
    expect(first).toEqual({ mode: "independent", revision: expect.any(String), animal: "fox",
      gender: "female", speakingLanguage: "pl", tone: "kind", timeZone: "Europe/Warsaw" });
    expect((await list()).find(c => c.id === sibling.clientId)?.memorySettings.mode).toBe("shared");
    const read = async () => (await db.select().from(deviceProfiles).where(eq(deviceProfiles.clientId, clientId)))[0];
    expect((await read()).history).toEqual([]);
    const history = [{ role: "user" as const, content: "private text" }];
    await db.update(deviceProfiles).set({ consentedAt: now, history }).where(eq(deviceProfiles.clientId, clientId));
    expect(await settings()).toEqual(first);
    for (const action of ["nudge", "push-ota"]) {
      expect((await api("/" + clientId + "/" + action, "POST", {})).status).toBe(403);
    }
    expect((await api("/" + clientId + "/ir/1/blast", "POST", {})).status).toBe(404);
    await stick.ready();
    stick.send({ type: "session.hello", kind: "stick", protocolVersion: PROTOCOL_VERSION, locale: "en", authToken: token });
    const welcome = await stick.waitFor(m => m.type === "session.welcome");
    expect(welcome.buddy).toMatchObject({ animal: "fox", gender: "female", speakingLanguage: "pl", tone: "kind" });
    expect((await patch({ ...choose, revision: first.revision, characterId: "dog_en_us_male", tone: "funny" })).status).toBe(200);
    await stick.closed;
    expect((await read()).history).toEqual(history);
    expect((await read()).consentedAt).toEqual(now);
    expect((await new AccountService(db, clients).ensureAccount(email)).buddy.id).toBe(buddy.id);
    const shared = { mode: "shared", revision: (await settings()).revision };
    expect((await patch(shared)).status).toBe(400);
    expect((await patch({ ...shared, confirmErase: false })).status).toBe(400);
    expect((await patch({ ...shared, confirmErase: true, revision: first.revision })).status).toBe(409);
    expect((await read()).history).toEqual(history);
    expect((await patch({ ...shared, confirmErase: true })).status).toBe(200);
    expect(await read()).toBeUndefined();
    const restored = await settings();
    expect(restored.mode).toBe("shared");
    expect((await patch(choose)).status).toBe(409);
    await db.update(accounts).set({ billingTier: "standard" }).where(eq(accounts.id, account.id));
    expect((await patch({ ...choose, revision: restored.revision })).status).toBe(403);
    expect(await settings()).toBeUndefined();
  } finally {
    stick.close();
    await core.stop();
    await sql.end({ timeout: 5 });
  }
}, 20000);
