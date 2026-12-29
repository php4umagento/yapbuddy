import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { accounts } from "../db/schema.js";
import { notePairFail, pairBlocked, rateKey } from "../gateway/handler.js";
import { integrationDbUrl } from "../test/harness.js";
import { utcDay } from "./billing.js";
import { ClientRegistry, StickLimitError } from "./clients.js";

const url = integrationDbUrl();

describe.runIf(Boolean(url))("ClientRegistry pairing (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  const clients = new ClientRegistry(db);

  const seedAccount = async () => {
    const id = randomUUID();
    const day = utcDay();
    await db.insert(accounts).values({
      id,
      email: `${id}@test.local`,
      periodStart: day,
      usageDay: day,
    });
    return id;
  };

  beforeAll(() => runMigrations(url!));
  afterAll(() => sql.end({ timeout: 5 }));

  it("consumePairCode returns conflict when two accounts claimed the same code", async () => {
    const a = await seedAccount();
    const b = await seedAccount();
    const code = "424242";
    expect(await clients.claimStickCode(a, code, "offer")).toBe(true);
    expect(await clients.claimStickCode(b, code, "offer")).toBe(true);
    expect(await clients.consumePairCode(code, "offer")).toBe("conflict");
    expect(await clients.consumePairCode(code, "offer")).toBeNull();
  });

  it("consumes only the claims bound to an offering connection", async () => {
    const a = await seedAccount();
    const code = "111111111111";
    expect(await clients.claimStickCode(a, code, "legitimate-offer")).toBe(true);
    expect(await clients.consumePairCode(code, "other-offer")).toBeNull();
    expect(await clients.consumePairCode(code, "legitimate-offer")).toMatchObject({ accountId: a });
    expect(await clients.consumePairCode(code, "legitimate-offer")).toBeNull();
  });

  it("selfhost maxActiveSticks=1 blocks a second Stick", async () => {
    const limited = new ClientRegistry(db, { maxActiveSticks: 1 });
    const a = await seedAccount();
    await limited.completeStickPair(a, { hardwareId: "aabbccddeeff", name: "Stick A" });
    await expect(
      limited.completeStickPair(a, { hardwareId: "112233445566", name: "Stick B" }),
    ).rejects.toBeInstanceOf(StickLimitError);
    await expect(limited.completeStickPair(a, { hardwareId: "aabbccddeeff" }))
      .rejects.toThrow("revoke_existing_stick_first");
    const [first] = await limited.list(a);
    await limited.revoke(a, first!.id);
    const again = await limited.completeStickPair(a, { hardwareId: "aabbccddeeff" });
    expect(again.clientId).toBeTruthy();
  });

  it("stores deviceModel from pair so a new AMOLED is not treated as stick-s3", async () => {
    const a = await seedAccount();
    const paired = await clients.completeStickPair(a, {
      hardwareId: "amoledhw0001",
      deviceModel: "amoled-216",
    });
    const row = await clients.get(a, paired.clientId);
    expect(row?.deviceModel).toBe("amoled-216");
  });
});

describe("pair.start rate limit helpers", () => {
  it("blocks an IP after enough fails in the window", () => {
    const ip = `203.0.113.${Math.floor(Math.random() * 200)}`;
    const now = Date.now();
    for (let i = 0; i < 10; i++) notePairFail(ip, now);
    expect(pairBlocked(ip, now)).toBe(true);
    expect(pairBlocked("198.51.100.1", now)).toBe(false);
  });

  it("rate-keys IPv6 by /64", () => {
    expect(rateKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
  });
});
