import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";

/**
 * Two path-based WebSocketServers on one HTTP server destroy each other's
 * sockets after 101. Route upgrades yourself with noServer: true instead.
 */
describe("dual websocket paths on one HTTP server", () => {
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("shared upgrade router keeps /ws usable alongside /ws/agents/plugin", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const talk = new WebSocketServer({ noServer: true });
    const plugin = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) => {
      const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
      if (pathname === "/ws") {
        talk.handleUpgrade(req, socket, head, (ws) => talk.emit("connection", ws, req));
        return;
      }
      if (pathname === "/ws/agents/plugin") {
        plugin.handleUpgrade(req, socket, head, (ws) => plugin.emit("connection", ws, req));
        return;
      }
      socket.destroy();
    });

    talk.on("connection", (ws) => {
      ws.on("message", (data) => ws.send(`talk:${String(data)}`));
    });
    plugin.on("connection", (ws) => {
      ws.on("message", (data) => ws.send(`plugin:${String(data)}`));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    close = () =>
      new Promise((resolve, reject) => {
        talk.close();
        plugin.close();
        server.close((err) => (err ? reject(err) : resolve()));
      });

    const ask = (path: string, payload: string) =>
      new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
        const timer = setTimeout(() => {
          ws.terminate();
          reject(new Error(`timeout ${path}`));
        }, 3000);
        ws.on("open", () => ws.send(payload));
        ws.on("message", (data) => {
          clearTimeout(timer);
          resolve(String(data));
          ws.close();
        });
        ws.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

    await expect(ask("/ws", "hi")).resolves.toBe("talk:hi");
    await expect(ask("/ws/agents/plugin", "yo")).resolves.toBe("plugin:yo");
  });
});
