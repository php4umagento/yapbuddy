import { describe, expect, it, vi } from "vitest";
import { loadEnv } from "@yapbuddy/config";
import { SessionHub, type LiveSession } from "../gateway/sessions.js";
import { createApi } from "./api.js";

describe("POST /api/clients/:id/revoke", () => {
  it("sends revoke, closes the socket, and drops the hub session", async () => {
    const hub = new SessionHub();
    const close = vi.fn();
    const send = vi.fn();
    const ws = { readyState: 1, OPEN: 1, send, close } as unknown as LiveSession["ws"];
    const session: LiveSession = {
      ws,
      accountId: "acc",
      clientId: "client-1",
      buddyId: "buddy",
      kind: "stick",
      audioChunks: [],
    };
    hub.add(session);

    const env = loadEnv({
      ...process.env,
      DATABASE_URL: "postgres://x/y",
      ALLOW_DEV_LOGIN: "1",
      BETTER_AUTH_SECRET: "x".repeat(32),
    });
    const revoke = vi.fn(async () => undefined);
    const remove = vi.fn(async () => undefined);
    const app = createApi({
      env,
      db: {},
      accounts: { ensureAccount: async () => ({ account: { id: "acc" } }) },
      clients: { revoke, remove, list: async () => [] },
      hub,
    } as never);

    const res = await app.fetch(
      new Request("http://core/api/clients/client-1/revoke", {
        method: "POST",
        headers: { "x-yapbuddy-token": "dev@localhost" },
      }),
    );
    expect(res.status).toBe(200);
    expect(revoke).toHaveBeenCalledWith("acc", "client-1");
    expect(remove).toHaveBeenCalledWith("acc", "client-1");
    expect(close).toHaveBeenCalled();
    expect(hub.onlineClients("acc")).toEqual([]);
  });
});
