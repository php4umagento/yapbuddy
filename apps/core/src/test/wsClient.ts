import WebSocket from "ws";
import { PROTOCOL_VERSION } from "@yapbuddy/protocol";

export type WsJson = Record<string, unknown> & { type?: string };

/** Minimal WS client that mirrors Stick/web protocol traffic for tests. */
export class FakeWsClient {
  readonly messages: WsJson[] = [];
  readonly binaries: Buffer[] = [];
  private ws: WebSocket;
  private openPromise: Promise<void>;
  /** Resolves when the server (or we) closed the socket. */
  readonly closed: Promise<void>;

  constructor(url: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(url, { headers });
    this.openPromise = new Promise((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
    this.closed = new Promise((resolve) => this.ws.once("close", () => resolve()));
    this.ws.on("message", (data, isBinary) => {
      if (isBinary) {
        this.binaries.push(Buffer.from(data as Buffer));
        return;
      }
      this.messages.push(JSON.parse(String(data)) as WsJson);
    });
  }

  async ready(): Promise<void> {
    await this.openPromise;
  }

  send(msg: object): void {
    this.ws.send(JSON.stringify({ v: PROTOCOL_VERSION, ...msg }));
  }

  sendBin(buf: Buffer): void {
    this.ws.send(buf);
  }

  async waitFor(
    pred: (m: WsJson) => boolean,
    timeoutMs = 8_000,
  ): Promise<WsJson> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = this.messages.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    const types = this.messages.map((m) => m.type).join(",");
    throw new Error(`timeout waiting for message (saw: ${types || "none"})`);
  }

  async waitBinary(minBytes = 44, timeoutMs = 8_000): Promise<Buffer> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const total = Buffer.concat(this.binaries);
      if (total.length >= minBytes) return total;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timeout waiting for binary (got ${Buffer.concat(this.binaries).length} B)`);
  }

  /** Stick-style: reassemble chunked WAV frames into one buffer. */
  assembledWav(): Buffer {
    return Buffer.concat(this.binaries);
  }

  close(): void {
    this.ws.close();
  }
}

export function silencePcm(ms = 200): Buffer {
  const samples = Math.round((16_000 * ms) / 1000);
  return Buffer.alloc(samples * 2);
}
