import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { accounts } from "../db/schema.js";
import { integrationDbUrl } from "../test/harness.js";
import { sha256Hex, deviceToken } from "../util/id.js";
import { ClientRegistry } from "./clients.js";

describe("client crypto helpers", () => {
  it("hashes device tokens stably", () => {
    const token = deviceToken();
    expect(sha256Hex(token)).toBe(sha256Hex(token));
    expect(sha256Hex(token)).not.toBe(sha256Hex(token + "x"));
  });
});

const url = integrationDbUrl();

describe.runIf(Boolean(url))("ClientRegistry.consumePairCode (needs DATABASE_URL)", () => {
  const { db, sql } = createDb(url ?? "");
  const registry = new ClientRegistry(db);
  const seed = async () => {
    const id = randomUUID();
    await db.insert(accounts).values({ id, email: `${id}@test.local` });
    return id;
  };
  const code = () => randomBytes(6).toString("hex").toUpperCase();

  beforeAll(() => runMigrations(url!));
  afterAll(() => sql.end({ timeout: 5 }));

  it("one live claim pairs its account, once", async () => {
    const [a, c] = [await seed(), code()];
    await registry.claimStickCode(a, c, "offer");
    expect(await registry.consumePairCode(c, "offer")).toMatchObject({ accountId: a });
    expect(await registry.consumePairCode(c, "offer")).toBeNull();
  });

  it("two accounts claiming one code is a conflict that burns both claims", async () => {
    const [a, b, c] = [await seed(), await seed(), code()];
    await registry.claimStickCode(a, c, "offer");
    await registry.claimStickCode(b, c, "offer");
    expect(await registry.consumePairCode(c, "offer")).toBe("conflict");
    expect(await registry.consumePairCode(c, "offer")).toBeNull();
  });
});
