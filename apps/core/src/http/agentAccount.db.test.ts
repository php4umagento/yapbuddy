import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../db/client.js";
import { AccountService } from "../services/accounts.js";
import { ClientRegistry } from "../services/clients.js";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";

const hasDb = Boolean(integrationDbUrl());
const ADMIN = "admin-break-glass-secret";

describe.runIf(hasDb)("per-account agent settings + inbound auth (needs DATABASE_URL)", () => {
  let core: TestCore;
  const stamp = Date.now();
  const alice = `agent-a-${stamp}@test.local`;
  const bob = `agent-b-${stamp}@test.local`;
  const ids: Record<string, string> = {};
  const pairTokens: Record<string, string> = {};

  const call = (who: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${core.httpBase}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(who ? { "x-yapbuddy-token": who } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });

  beforeAll(async () => {
    process.env.ADMIN_API_SECRET = ADMIN;
    // Legacy Core env must not authenticate inbound calls or configure backends.
    process.env.HERMES_BASE_URL = "http://env-hermes.test";
    process.env.HERMES_API_TOKEN = "legacy-env-token";
    core = await startTestCore();
    for (const email of [alice, bob]) {
      const r = (await (await call(email, "POST", "/api/auth/dev-login", { email })).json()) as { accountId: string };
      ids[email] = r.accountId;
    }
  }, 60_000);

  afterAll(async () => {
    delete process.env.ADMIN_API_SECRET;
    delete process.env.HERMES_BASE_URL;
    delete process.env.HERMES_API_TOKEN;
    try {
      const db = createDb(integrationDbUrl()!);
      const svc = new AccountService(db, new ClientRegistry(db));
      await svc.deleteByEmail(alice);
      await svc.deleteByEmail(bob);
    } catch {
      /* best-effort */
    }
    await core?.stop();
  });

  it("GET lists every backend as available and nothing configured until the account saves it", async () => {
    const r = (await (await call(alice, "GET", "/api/account/agent")).json()) as any;
    expect(r.available).toEqual({ buddy: true, hermes: true, openclaw: true, pipedream: true, webhook: true });
    expect(r.configured).toMatchObject({ hermes: false, openclaw: false, pipedream: false });
    expect(r.pluginOnline).toEqual({ hermes: false, openclaw: false });
    expect(r.coreUrl).toBeTruthy();
    expect(r.pluginWsUrl).toMatch(/\/ws\/agents\/plugin$/);
    expect(r.agentPairToken).toBeNull();
  });

  it("PATCH hermes two_way mints a pair token without requiring a home URL", async () => {
    const res = await call(alice, "PATCH", "/api/account/agent", { brainBackend: "hermes", brainDirection: "two_way" });
    expect(res.status).toBe(200);
    const r = (await res.json()) as any;
    expect(r.brainBackend).toBe("hermes");
    expect(r.agentPairToken).toMatch(/^ybp_/);
    expect(r.configured.hermes).toBe(true);
    expect(r.pluginInstall.hermes.length).toBeGreaterThan(0);
    pairTokens[alice] = r.agentPairToken;
  });

  it("PATCH pipedream two_way requires client id + secret + project", async () => {
    const res = await call(alice, "PATCH", "/api/account/agent", {
      brainBackend: "pipedream",
      pipedreamClientId: "cid",
      pipedreamProjectId: "proj",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "pipedream_credentials_required" });
  });

  it("PATCH openclaw two_way mints a pair token; rotate replaces it", async () => {
    const res = await call(bob, "PATCH", "/api/account/agent", {
      brainBackend: "openclaw",
      brainDirection: "two_way",
    });
    expect(res.status).toBe(200);
    const r = (await res.json()) as any;
    expect(r.agentPairToken).toMatch(/^ybp_/);
    expect(r.configured.openclaw).toBe(true);
    pairTokens[bob] = r.agentPairToken;

    const rotated = await call(bob, "PATCH", "/api/account/agent", { rotatePairToken: true });
    expect(rotated.status).toBe(200);
    const r2 = (await rotated.json()) as any;
    expect(r2.agentPairToken).toMatch(/^ybp_/);
    expect(r2.agentPairToken).not.toBe(pairTokens[bob]);
    pairTokens[bob] = r2.agentPairToken;
  });

  it("inbound invoke matches the Bearer against that account's pair token", async () => {
    // Alice switched away to pipedream attempt above — restore Hermes for invoke gate.
    const restore = await call(alice, "PATCH", "/api/account/agent", {
      brainBackend: "hermes",
      brainDirection: "two_way",
    });
    expect(restore.status).toBe(200);
    const restored = (await restore.json()) as any;
    pairTokens[alice] = restored.agentPairToken;

    const ok = await call(null, "POST", "/api/agents/invoke", { accountId: ids[alice], command: "caption", text: "hi" }, {
      authorization: `Bearer ${pairTokens[alice]}`,
    });
    expect(ok.status).toBe(200);

    const crossAccount = await call(null, "POST", "/api/agents/invoke", { accountId: ids[bob], command: "caption", text: "hi" }, {
      authorization: `Bearer ${pairTokens[alice]}`,
    });
    expect(crossAccount.status).toBe(401);

    const legacyEnv = await call(null, "POST", "/api/agents/invoke", { accountId: ids[alice], command: "caption", text: "hi" }, {
      authorization: "Bearer legacy-env-token",
    });
    expect(legacyEnv.status).toBe(401);

    const byEmail = await call(null, "POST", "/api/agents/hermes/notify", { email: alice, text: "" }, {
      authorization: `Bearer ${pairTokens[alice]}`,
    });
    expect(byEmail.status).toBe(400);
  });

  it("admin break-glass still works for any account", async () => {
    const r = await call(null, "POST", "/api/agents/invoke", { accountId: ids[bob], command: "caption", text: "hi" }, {
      "x-yapbuddy-admin-secret": ADMIN,
    });
    expect(r.status).toBe(200);
  });

  it("profile read requires the addressed account's pair token", async () => {
    const mine = await call(null, "GET", `/api/agents/profile?accountId=${ids[alice]}`, undefined, {
      authorization: `Bearer ${pairTokens[alice]}`,
    });
    expect(mine.status).toBe(200);
    const theirs = await call(null, "GET", `/api/agents/profile?accountId=${ids[bob]}`, undefined, {
      authorization: `Bearer ${pairTokens[alice]}`,
    });
    expect(theirs.status).toBe(401);
  });

  it("pipedream webhook verifies HMAC with the account's own secret", async () => {
    const save = await call(bob, "PATCH", "/api/account/agent", {
      brainBackend: "pipedream",
      brainDirection: "two_way",
      pipedreamClientId: "bob_cid",
      pipedreamClientSecret: "bob_csecret",
      pipedreamProjectId: "proj_bob",
      pipedreamWebhookSecret: "bob-pd-hmac",
    });
    expect(save.status).toBe(200);
    expect(((await save.json()) as any).pipedreamWebhookSecretSet).toBe(true);

    const raw = JSON.stringify({ accountId: ids[bob], command: "caption", text: "Doorbell", eventId: "doorbell-1", issuedAt: Date.now() });
    const sig = createHmac("sha256", "bob-pd-hmac").update(raw).digest("hex");
    const good = await call(null, "POST", "/api/agents/pipedream/webhook", raw, { "x-pd-signature": sig });
    expect(good.status).toBe(200);

    const duplicate = await call(null, "POST", "/api/agents/pipedream/webhook", raw, { "x-pd-signature": sig });
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true });

    const stale = JSON.stringify({ ...JSON.parse(raw), issuedAt: Date.now() - 360_000 });
    const staleSig = createHmac("sha256", "bob-pd-hmac").update(stale).digest("hex");
    expect((await call(null, "POST", "/api/agents/pipedream/webhook", stale, { "x-pd-signature": staleSig })).status).toBe(400);

    const wrongKey = createHmac("sha256", "someone-else").update(raw).digest("hex");
    const bad = await call(null, "POST", "/api/agents/pipedream/webhook", raw, { "x-pd-signature": wrongKey });
    expect(bad.status).toBe(401);
  });

  it("Pipedream Connect needs the account's own credentials", async () => {
    const r = await call(alice, "POST", "/api/account/pipedream/connect");
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "pipedream_credentials_required" });
  });

  it("POST /api/account/agent/test probes buddy ok and plugin offline", async () => {
    const buddy = await call(alice, "POST", "/api/account/agent/test", {
      brainBackend: "buddy",
      brainDirection: "two_way",
    });
    expect(buddy.status).toBe(200);
    expect(await buddy.json()).toMatchObject({ ok: true, backend: "buddy", detail: "buddy_ready" });

    await call(alice, "PATCH", "/api/account/agent", {
      brainBackend: "hermes",
      brainDirection: "two_way",
    });
    const hermes = await call(alice, "POST", "/api/account/agent/test", {
      brainBackend: "hermes",
      brainDirection: "two_way",
    });
    expect(hermes.status).toBe(200);
    expect(await hermes.json()).toMatchObject({
      ok: false,
      backend: "hermes",
      detail: "plugin_offline",
      pluginOnline: false,
    });
    // Unauthenticated 401 lives in api.auth.test.ts — the harness enables dev login.
  });
});
