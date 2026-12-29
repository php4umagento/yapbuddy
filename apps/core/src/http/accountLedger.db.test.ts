import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { LEDGER_RETENTION_DAYS } from "../services/ledger.js";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";

const hasDb = Boolean(integrationDbUrl());

describe.runIf(hasDb)("Account Ledger panel API (needs DATABASE_URL)", () => {
  let core: TestCore;
  const email = `ledger-${Date.now()}@test.local`;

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

  it("POST/GET/DELETE ledger entries with named books + 30-day retention", async () => {
    const empty = (await (await call("GET", "/api/account/ledger")).json()) as {
      retentionDays: number;
      entries: unknown[];
      books: string[];
      totalsToday: Record<string, unknown>;
    };
    expect(empty.retentionDays).toBe(LEDGER_RETENTION_DAYS);
    expect(empty.entries).toEqual([]);
    expect(empty.books).toEqual([]);

    const defaulted = await call("POST", "/api/account/ledger", {
      kind: "water",
      amount: 250,
      unit: "ml",
    });
    expect(defaulted.status).toBe(200);
    const defRow = (await defaulted.json()) as { entry: { book: string; amount: number } };
    expect(defRow.entry.book).toBe("default");
    expect(defRow.entry.amount).toBe(250);

    const added = await call("POST", "/api/account/ledger", {
      book: "hydration",
      kind: "water",
      amount: 500,
      unit: "ml",
      label: "bottle",
    });
    expect(added.status).toBe(200);
    const row = (await added.json()) as {
      entry: { id: string; book: string; kind: string; amount: number };
    };
    expect(row.entry.book).toBe("hydration");
    expect(row.entry.kind).toBe("water");
    expect(row.entry.amount).toBe(500);

    await call("POST", "/api/account/ledger", {
      book: "food",
      kind: "calories",
      amount: 400,
      label: "lunch",
    });

    const listed = (await (await call("GET", "/api/account/ledger")).json()) as {
      books: string[];
      entries: Array<{ id: string; book: string; kind: string }>;
    };
    expect(listed.books.sort()).toEqual(["default", "food", "hydration"]);
    expect(listed.entries.length).toBe(3);

    const filtered = (await (
      await call("GET", "/api/account/ledger?book=hydration")
    ).json()) as {
      entries: Array<{ book: string; kind: string }>;
      totalsToday: { water?: { sum: number } };
    };
    expect(filtered.entries.map((e) => e.book)).toEqual(["hydration"]);
    expect(filtered.totalsToday.water?.sum).toBe(500);

    const delOne = await call("DELETE", `/api/account/ledger/${row.entry.id}`);
    expect(delOne.status).toBe(200);

    const clearedBook = await call("DELETE", "/api/account/ledger?book=food");
    expect(clearedBook.status).toBe(200);
    const left = (await (await call("GET", "/api/account/ledger")).json()) as {
      entries: Array<{ book: string; amount: number }>;
      books: string[];
    };
    expect(left.books).toEqual(["default"]);
    expect(left.entries.map((e) => [e.book, e.amount])).toEqual([["default", 250]]);

    const clearedAll = await call("DELETE", "/api/account/ledger");
    expect(clearedAll.status).toBe(200);
    const again = (await (await call("GET", "/api/account/ledger")).json()) as {
      entries: unknown[];
      books: string[];
    };
    expect(again.entries).toEqual([]);
    expect(again.books).toEqual([]);
  });
});
