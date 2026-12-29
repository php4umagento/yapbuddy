import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { accounts } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";
import { utcDay } from "./billing.js";
import { DeviceSetupService } from "./deviceSetup.js";

const url = integrationDbUrl();

describe.runIf(Boolean(url))("DeviceSetupService (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  const setup = new DeviceSetupService(db);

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

  it("merges steps with first-write-wins and marks done", async () => {
    const accountId = await seedAccount();
    const hw = "AABBCC";
    const a = await setup.mark(accountId, hw, ["flash_started", "serial_connected"]);
    expect(a.steps.flash_started).toBeTruthy();
    expect(a.steps.serial_connected).toBeTruthy();
    expect(a.done).toBe(false);

    const firstFlash = a.steps.flash_started!;
    await new Promise((r) => setTimeout(r, 5));
    const b = await setup.mark(accountId, hw, ["flash_started", "wifi_ok"]);
    expect(b.steps.flash_started).toBe(firstFlash);
    expect(b.steps.wifi_ok).toBeTruthy();

    const c = await setup.mark(accountId, hw, ["paired", "done"], { clientId: null });
    expect(c.done).toBe(true);
    expect(c.steps.paired).toBeTruthy();
    expect(c.steps.done).toBeTruthy();

    const got = await setup.get(accountId, hw);
    expect(got?.done).toBe(true);
  });

  it("rejects bad hardware id / empty steps", async () => {
    const accountId = await seedAccount();
    await expect(setup.mark(accountId, "ab", ["flash_started"])).rejects.toThrow(/bad_hardware/);
    await expect(setup.mark(accountId, "ABCDEF", ["nope"])).rejects.toThrow(/no_steps/);
  });
});
