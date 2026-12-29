import { describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { createApi } from "./api.js";

function app(allowDevLogin: "0" | "1") {
  const env = loadEnv({
    ...process.env,
    DATABASE_URL: "postgres://x/y",
    ALLOW_DEV_LOGIN: allowDevLogin,
    INDEPENDENT_VOICE: "0",
    DEPLOY_MODE: "selfhosted",
  });
  const accounts = { ensureAccount: async () => ({ account: { id: "acc" } }) };
  const clients = { list: async () => [] };
  const hub = { onlineClients: () => [] };
  const firmware = { getActiveStable: async () => null, listStable: async () => [] };
  return createApi({ env, accounts, clients, hub, firmware } as never);
}

describe("hosted geo gate", () => {
  function hostedApp() {
    const env = loadEnv({
      ...process.env,
      DATABASE_URL: "postgres://x/y",
      DEPLOY_MODE: "hosted",
      ALLOW_DEV_LOGIN: "0",
      ADMIN_API_SECRET: "ops-secret",
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    const accounts = { ensureAccount: async () => ({ account: { id: "acc" } }) };
    const clients = { list: async () => [] };
    const hub = { onlineClients: () => [] };
    const firmware = { getActiveStable: async () => null, listStable: async () => [] };
    return createApi({ env, accounts, clients, hub, firmware } as never);
  }

  it("denies hosted API calls that did not come through the Cloudflare edge", async () => {
    const res = await hostedApp().fetch(new Request("http://core/api/clients"));
    expect(res.status).toBe(451);
    expect(await res.json()).toEqual({ error: "geo_restricted" });
  });

  it("lets the host admin secret past geo so staging OTA push can run on localhost", async () => {
    const denied = await hostedApp().fetch(new Request("http://core/api/admin/turns"));
    expect(denied.status).toBe(451);

    const allowed = await hostedApp().fetch(
      new Request("http://core/api/admin/turns", {
        headers: { "x-yapbuddy-admin-secret": "ops-secret" },
      }),
    );
    expect(allowed.status).toBe(200);
  });
});

describe("API caller identity", () => {
  it("rejects a bare email header unless dev login is on", async () => {
    const req = () => new Request("http://core/api/clients", { headers: { "x-yapbuddy-token": "victim@example.com" } });
    expect((await app("0").fetch(req())).status).toBe(401);
    expect((await app("1").fetch(req())).status).toBe(200);
  });

  it("requires authentication and the private voice flag before changing memory", async () => {
    const req = () => new Request("http://core/api/clients/stick/memory", {
      method: "PATCH", headers: { "x-yapbuddy-token": "victim@example.com" },
    });
    expect((await app("0").fetch(req())).status).toBe(401);
    expect((await app("1").fetch(req())).status).toBe(403);
  });

  it("rejects the agent connection test without a session", async () => {
    const res = await app("0").fetch(
      new Request("http://core/api/account/agent/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brainBackend: "buddy" }),
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("hosted Turnstile", () => {
  const edge = {
    "cf-ipcountry": "GB",
    "x-yb-geo-edge": "cloudflare",
    "content-type": "application/json",
  };

  function hostedApp(secret?: string) {
    const env = loadEnv({
      ...process.env,
      DATABASE_URL: "postgres://x/y",
      DEPLOY_MODE: "hosted",
      ALLOW_DEV_LOGIN: "1",
      ADMIN_API_SECRET: "ops-secret",
      BETTER_AUTH_SECRET: "x".repeat(32),
      ...(secret ? { TURNSTILE_SECRET_KEY: secret, TURNSTILE_SITE_KEY: "site" } : {}),
    });
    const accounts = {
      ensureAccount: async () => ({
        account: { id: "acc" },
        buddy: { id: "b" },
      }),
    };
    const clients = { list: async () => [] };
    const hub = { onlineClients: () => [] };
    const firmware = { getActiveStable: async () => null, listStable: async () => [] };
    return createApi({ env, accounts, clients, hub, firmware } as never);
  }

  it("rejects hosted magic-link send without a Turnstile token", async () => {
    const res = await hostedApp("turnstile-secret").fetch(
      new Request("http://core/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: edge,
        body: JSON.stringify({ email: "new@example.com" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "turnstile_required" });
  });

  it("rejects hosted desk login without a Turnstile token", async () => {
    const res = await hostedApp("turnstile-secret").fetch(
      new Request("http://core/api/auth/dev-login", {
        method: "POST",
        headers: edge,
        body: JSON.stringify({ email: "new@example.com" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "turnstile_required" });
  });
});
