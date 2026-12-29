import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { integrationDbUrl, startTestCore, type TestCore } from "../test/harness.js";
import { anonymousVictim, MAX_ANONYMOUS_PER_IP, MAX_ANONYMOUS_SOCKETS } from "./handler.js";

describe("anonymousVictim", () => {
  it("takes from the busiest address when full, never a lone socket", () => {
    const open = new Map<number, string>([[0, "stick"]]);
    for (let i = 1; i <= MAX_ANONYMOUS_SOCKETS; i++) open.set(i, `flood${i % 50}`);
    expect(anonymousVictim(open, "flood0")).not.toBe(0);
    expect(anonymousVictim(open, "newcomer")).not.toBe(0);
  });
});

describe.runIf(Boolean(integrationDbUrl()))("anonymous /ws limit (needs DATABASE_URL)", () => {
  let core: TestCore;
  const sockets: WebSocket[] = [];
  const open = async () => {
    const ws = new WebSocket(core.wsUrl);
    sockets.push(ws);
    await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
    return ws;
  };

  beforeAll(async () => {
    core = await startTestCore();
  }, 60_000);
  afterAll(async () => {
    for (const ws of sockets) ws.terminate();
    await core.stop();
  });

  it("drops the address's oldest silent socket and keeps signed-in ones", async () => {
    const signedIn = await open();
    const welcomed = new Promise<void>((resolve) =>
      signedIn.on("message", (data) => {
        if (String(data).includes('"session.welcome"')) resolve();
      }),
    );
    signedIn.send(JSON.stringify({ v: 1, type: "session.hello", kind: "web", protocolVersion: 1, locale: "en", authToken: "anon-limit@localhost" }));
    await welcomed;

    const first = await open();
    const dropped = new Promise((resolve) => first.once("close", resolve));
    const second = await open();
    for (let i = 2; i <= MAX_ANONYMOUS_PER_IP; i++) await open();

    await dropped;
    expect(second.readyState).toBe(WebSocket.OPEN);
    expect(signedIn.readyState).toBe(WebSocket.OPEN);
  }, 30_000);
});
