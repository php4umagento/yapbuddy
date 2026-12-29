import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { accounts, clients } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";
import { utcDay } from "./billing.js";
import { DeviceIntentsService, SETTINGS_TTL_MS } from "./deviceIntents.js";

const url = integrationDbUrl();

describe.runIf(Boolean(url))("DeviceIntentsService (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  const intents = new DeviceIntentsService(db);

  const seed = async () => {
    const accountId = randomUUID();
    const clientId = `client_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const day = utcDay();
    await db.insert(accounts).values({
      id: accountId,
      email: `${accountId}@test.local`,
      periodStart: day,
      usageDay: day,
    });
    await db.insert(clients).values({
      id: clientId,
      accountId,
      kind: "stick",
      name: `Stick ${clientId.slice(-4)}`,
      status: "active",
    });
    return { accountId, clientId };
  };

  beforeAll(() => runMigrations(url!));
  afterAll(() => sql.end({ timeout: 5 }));

  it("latest-per-kind replaces prior pending", async () => {
    const { accountId, clientId } = await seed();
    const a = (await intents.enqueue(accountId, clientId, "nudge", { text: "one" }, 0))!;
    const b = (await intents.enqueue(accountId, clientId, "nudge", { text: "two" }, 0))!;
    expect(b.id).not.toBe(a.id);
    const pending = await intents.listPending(clientId);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.id).toBe(b.id);
    expect(pending[0]!.value).toMatchObject({ text: "two" });
  });

  it("settings get a 12h TTL; different kinds coexist", async () => {
    const { accountId, clientId } = await seed();
    const vol = (await intents.enqueue(accountId, clientId, "volume", { speakerVolume: 40 }, 0))!;
    const lay = (await intents.enqueue(accountId, clientId, "layout", { uiTheme: "classic" }, 0))!;
    expect(vol.expiresAt.getTime() - vol.createdAt.getTime()).toBe(SETTINGS_TTL_MS);
    const pending = await intents.listPending(clientId);
    expect(pending.map((p) => p.kind).sort()).toEqual(["layout", "volume"]);
    expect(lay.kind).toBe("layout");
  });

  it("allows only one server to claim the same pending delivery", async () => {
    const { accountId, clientId } = await seed();
    const row = (await intents.enqueue(accountId, clientId, "speak", { text: "one" }, 0))!;
    const claims = await Promise.all([intents.claim(row.id, 0), intents.claim(row.id, 0)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it("markDone clears pending", async () => {
    const { accountId, clientId } = await seed();
    const row = (await intents.enqueue(accountId, clientId, "speak", { text: "hi" }, 0))!;
    await intents.markDone(row.id, true, "delivered");
    expect(await intents.listPending(clientId)).toHaveLength(0);
  });
});
