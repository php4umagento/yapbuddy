import { describe, expect, it } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { createAdminGate } from "./admin-auth.js";

function ctx(headers: Record<string, string>) {
  const h = new Headers(headers);
  return {
    req: {
      raw: new Request("http://core/api/admin/accounts", { headers: h }),
      header: (k: string) => h.get(k) ?? undefined,
    },
  };
}

describe("createAdminGate", () => {
  it("accepts break-glass secret without a session", async () => {
    const env = loadEnv({
      DATABASE_URL: "postgres://x/y",
      ADMIN_API_SECRET: "ops-secret",
      ALLOW_DEV_LOGIN: "0",
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    const { requireAdmin } = createAdminGate({
      env,
      accounts: { ensureAccount: async () => ({ account: { role: "user" } }) } as never,
    });
    expect(await requireAdmin(ctx({ "x-yapbuddy-admin-secret": "ops-secret" }))).toBeNull();
    expect((await requireAdmin(ctx({})))?.status).toBe(401);
  });

  it("accepts a signed-in admin via ALLOW_DEV_LOGIN email", async () => {
    const env = loadEnv({
      DATABASE_URL: "postgres://x/y",
      ALLOW_DEV_LOGIN: "1",
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    const { requireAdmin } = createAdminGate({
      env,
      accounts: {
        ensureAccount: async (email: string) => ({
          account: { role: email === "boss@localhost" ? "admin" : "user" },
        }),
      } as never,
    });
    expect(await requireAdmin(ctx({ "x-yapbuddy-token": "boss@localhost" }))).toBeNull();
    expect((await requireAdmin(ctx({ "x-yapbuddy-token": "pleb@localhost" })))?.status).toBe(403);
  });
});
