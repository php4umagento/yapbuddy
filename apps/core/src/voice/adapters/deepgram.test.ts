import { afterAll, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { openDeepgramLive } from "./deepgram.js";

describe("openDeepgramLive", () => {
  const server = new WebSocketServer({ port: 0 });
  afterAll(() => void server.close());
  const url = () => `ws://127.0.0.1:${(server.address() as { port: number }).port}`;

  it("sends audio queued before open, then returns the joined finals", async () => {
    let bytes = 0;
    server.once("connection", (ws) =>
      ws.on("message", (data, isBinary) => {
        if (isBinary) return void (bytes += (data as Buffer).length);
        const alt = (transcript: string) => ({ alternatives: [{ transcript }] });
        ws.send(JSON.stringify({ is_final: true, channel: alt("one") }));
        ws.send(JSON.stringify({ is_final: true, from_finalize: true, channel: alt("two") }));
      }),
    );
    const live = openDeepgramLive("k", "pl", url());
    live.write(Buffer.alloc(64));
    await expect(live.finish()).resolves.toBe("one two");
    expect(bytes).toBe(64);
  });

  it("stops forwarding audio past the per-hold cap", async () => {
    let bytes = 0;
    server.once("connection", (ws) =>
      ws.on("message", (data, isBinary) => {
        if (isBinary) return void (bytes += (data as Buffer).length);
        ws.send(JSON.stringify({ from_finalize: true }));
      }),
    );
    const live = openDeepgramLive("k", "pl", url());
    live.write(Buffer.alloc(320_000));
    live.write(Buffer.alloc(2));
    await live.finish();
    expect(bytes).toBe(320_000);
  });

  it("rejects when the socket drops, so the caller can fall back", async () => {
    server.once("connection", (ws) => ws.close());
    await expect(openDeepgramLive("k", "pl", url()).finish()).rejects.toThrow();
  });
});
