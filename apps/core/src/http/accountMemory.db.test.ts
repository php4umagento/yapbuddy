import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createDb } from "../db/client.js";
import { buddies } from "../db/schema.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";

const hasDb = Boolean(integrationDbUrl());

describe.runIf(hasDb)("Account Memory panel API (needs DATABASE_URL)", () => {
  let core: TestCore;
  const email = `memory-${Date.now()}@test.local`;

  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${core.httpBase}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-yapbuddy-token": email },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    core = await startTestCore();
    await call("POST", "/api/auth/dev-login", { email });
  }, 60_000);

  afterAll(async () => {
    try {
      const { db, sql } = createDb(integrationDbUrl()!);
      const svc = new AccountService(db, new ClientRegistry(db));
      await svc.deleteByEmail(email);
      await sql.end({ timeout: 5 });
    } catch {
      /* best-effort */
    }
    await core?.stop();
  });

  it("GET/PATCH/DELETE memory facts for the signed-in buddy", async () => {
    const empty = (await (await call("GET", "/api/account/memory")).json()) as {
      facts: Record<string, string>;
      keys: string[];
    };
    expect(empty.keys).toContain("name");
    expect(empty.facts.name ?? "").toBe("");

    const patched = await call("PATCH", "/api/account/memory", {
      name: "Alex",
      lives: "Warsaw",
      likes: "tea",
    });
    expect(patched.status).toBe(200);
    const after = (await patched.json()) as { facts: Record<string, string> };
    expect(after.facts).toMatchObject({ name: "Alex", lives: "Warsaw", likes: "tea" });

    const forgot = (await (
      await call("PATCH", "/api/account/memory", { likes: null })
    ).json()) as { facts: Record<string, string> };
    expect(forgot.facts.likes).toBeUndefined();
    expect(forgot.facts.name).toBe("Alex");

    const cleared = await call("DELETE", "/api/account/memory");
    expect(cleared.status).toBe(200);
    const again = (await (await call("GET", "/api/account/memory")).json()) as {
      facts: Record<string, string>;
    };
    expect(again.facts).toEqual({});

    // homeCity stays in sync with lives
    await call("PATCH", "/api/account/memory", { lives: "Krakow" });
    const { db, sql } = createDb(integrationDbUrl()!);
    try {
      const { account } = await new AccountService(db, new ClientRegistry(db)).ensureAccount(email);
      const row = (
        await db.select().from(buddies).where(eq(buddies.accountId, account.id)).limit(1)
      )[0];
      expect(row?.homeCity).toBe("Krakow");
    } finally {
      await sql.end({ timeout: 5 });
    }
  });
});
