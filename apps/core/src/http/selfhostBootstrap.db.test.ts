import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";

const hasDb = Boolean(integrationDbUrl());
const TOKEN = "bootstrap-token-16ok";

describe.runIf(hasDb)("self-host owner bootstrap (needs DATABASE_URL)", () => {
  let core: TestCore;
  const owner = `owner-${Date.now()}@test.local`;

  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${core.httpBase}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    core = await startTestCore({
      ALLOW_DEV_LOGIN: "0",
      OWNER_BOOTSTRAP_TOKEN: TOKEN,
      BETTER_AUTH_SECRET: "test-better-auth-secret-32chars!!",
      DEPLOY_MODE: "selfhosted",
    });
  }, 60_000);

  afterAll(async () => {
    try {
      const db = createDb(integrationDbUrl()!);
      const svc = new AccountService(db, new ClientRegistry(db));
      await svc.deleteByEmail(owner);
    } catch {
      /* best-effort */
    }
    await core?.stop();
  });

  it("public config shows locked self-host auth flags", async () => {
    const r = (await (await call("GET", "/api/config/public")).json()) as {
      auth: { bootstrapRequired: boolean; passwordLogin: boolean; devLogin: boolean };
    };
    expect(r.auth.devLogin).toBe(false);
    expect(r.auth.passwordLogin).toBe(true);
    expect(typeof r.auth.bootstrapRequired).toBe("boolean");
  });

  it("rejects bad token; one-shot bootstrap then 409", async () => {
    const cfg = (await (await call("GET", "/api/config/public")).json()) as {
      auth: { bootstrapRequired: boolean };
    };
    if (!cfg.auth.bootstrapRequired) {
      // Shared test DB already has accounts — only assert bad-token / already path.
      const again = await call("POST", "/api/auth/selfhost/bootstrap", {
        email: owner,
        password: "password1",
        token: TOKEN,
      });
      expect(again.status).toBe(409);
      return;
    }

    const bad = await call("POST", "/api/auth/selfhost/bootstrap", {
      email: owner,
      password: "password1",
      token: "wrong-token-xxxxx",
    });
    expect(bad.status).toBe(401);
    expect(await bad.json()).toEqual({ error: "bad_token" });

    const ok = await call("POST", "/api/auth/selfhost/bootstrap", {
      email: owner,
      password: "password1",
      token: TOKEN,
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { ok: boolean; email: string };
    expect(body.ok).toBe(true);
    expect(body.email).toBe(owner);

    const again = await call("POST", "/api/auth/selfhost/bootstrap", {
      email: `other-${Date.now()}@test.local`,
      password: "password1",
      token: TOKEN,
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_bootstrapped" });
  });
});
