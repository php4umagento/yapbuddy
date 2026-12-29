import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { accounts, clients, turnReservations } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";
import { BillingService, utcDay } from "./billing.js";

const url = integrationDbUrl();

describe.runIf(Boolean(url))("BillingService atomic counters (needs DATABASE_URL)", () => {
  const env = loadEnv({
    DEPLOY_MODE: "hosted",
    NODE_ENV: "development",
    ALLOW_HOSTED_DEV: "1",
    BETTER_AUTH_SECRET: "x".repeat(32),
    HOSTED_TRIAL_TURNS: "5",
    HOSTED_DAILY_CAP: "80",
  });
  const { db, sql } = createDb(url ?? "");
  const billing = new BillingService(db, env);

  const seed = async (bonusTurns: number) => {
    const id = randomUUID();
    await db.insert(accounts).values({
      id,
      email: `${id}@test.local`,
      entitlementActive: true, ageAttestedAt: new Date(), legalAcceptedAt: new Date(), cloudAiConsentedAt: new Date(),
      periodStart: utcDay(),
      usageDay: utcDay(),
      bonusTurns,
    });
    return id;
  };
  const row = async (id: string) =>
    (await db.select().from(accounts).where(eq(accounts.id, id)))[0]!;

  beforeAll(() => runMigrations(url!));
  afterAll(() => sql.end({ timeout: 5 }));

  it("20 parallel turns on a 5-turn trial spend exactly 5, never more", async () => {
    const id = await seed(0);
    await Promise.all(Array.from({ length: 20 }, () => billing.consumeTurn(id)));
    const a = await row(id);
    expect(a.turnsUsedPeriod).toBe(5);
    expect(a.turnsUsedDay).toBe(5);
  });

  it("parallel turns spill into bonus turns exactly once each", async () => {
    const id = await seed(3);
    await Promise.all(Array.from({ length: 20 }, () => billing.consumeTurn(id)));
    const a = await row(id);
    expect(a.turnsUsedPeriod).toBe(5);
    expect(a.bonusTurns).toBe(0);
    expect(a.turnsUsedDay).toBe(8);
  });

  it("a top-up racing with turns is not overwritten", async () => {
    const id = await seed(0);
    await Promise.all([
      ...Array.from({ length: 5 }, () => billing.consumeTurn(id)),
      billing.addBonusTurns(id, 10),
    ]);
    const a = await row(id);
    expect(a.turnsUsedPeriod).toBe(5);
    expect(a.bonusTurns).toBe(10);
  });

  it("reserves the daily and device limits separately and makes settlement idempotent", async () => {
    const id = await seed(0);
    const devices = [randomUUID(), randomUUID()].map(clientId => ({ clientId }));
    await db.insert(clients).values(devices.map(({ clientId }) => ({
      id: clientId, accountId: id, kind: "stick", name: clientId, monthlyLimit: 1,
    })));
    const concurrent = await Promise.all(devices.map(() => billing.reserveTurn(id, [devices[0]])));
    const winner = concurrent.find(r => r.usage.allowed)!;
    expect(concurrent.filter(r => r.usage.allowed)).toHaveLength(1);
    expect(concurrent.find(r => !r.usage.allowed)?.usage.blockReason).toBe("device_limit");
    await Promise.all([winner.finish(), winner.finish()]);
    expect((await row(id)).turnsUsedPeriod).toBe(1);
    await db.update(accounts).set({ turnsUsedDay: 79 }).where(eq(accounts.id, id));
    const daily = await billing.reserveTurn(id, [devices[1]]);
    expect(daily.usage.allowed).toBe(true);
    expect((await billing.assertCanTalk(id)).blockReason).toBe("quota_daily");
    await daily.release();
    expect((await billing.assertCanTalk(id)).allowed).toBe(true);
    expect((await row(id)).turnsUsedDay).toBe(79);
  });

  it("reclaims abandoned capacity without charging or double spending a late receipt", async () => {
    const id = await seed(0);
    const clientId = randomUUID();
    await db.insert(clients).values({ id: clientId, accountId: id, kind: "stick", name: clientId });
    await db.update(accounts).set({ turnsUsedPeriod: 4 }).where(eq(accounts.id, id));
    const old = await billing.reserveTurn(id, [{ clientId }]);
    await db.update(turnReservations).set({ expiresAt: new Date(0) }).where(eq(turnReservations.accountId, id));
    const retry = await billing.reserveTurn(id, [{ clientId }]);
    expect(retry.usage.allowed).toBe(true);
    await old.finish();
    expect((await row(id)).turnsUsedPeriod).toBe(4);
    await retry.finish();
    expect((await row(id)).turnsUsedPeriod).toBe(5);
  });
});
