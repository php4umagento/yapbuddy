import { abuse, abuseKey } from "../util/abuse.js";
import { clientIp } from "../util/clientIp.js";
import { floodKey } from "../util/rateLimit.js";
import { type WebSocket, type WebSocketServer } from "ws";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts } from "../db/schema.js";
import type { SessionHub } from "../gateway/sessions.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { accountBrain, getBuddyForAccount, buddyToPersona } from "../services/persona.js";
import { timingSafeEqual } from "node:crypto";
import {
  PLUGIN_PROTOCOL_V,
  parsePluginFrame,
} from "./pluginProtocol.js";
import type { PluginSessionHub } from "./pluginSession.js";
import { inboundGate } from "./providerGate.js";
import { speakToAccount } from "./speakToAccount.js";
import { invokeOpenClawNode } from "./openclaw.js";

function sameSecret(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * WebSocket path for Hermes/OpenClaw plugins: `/ws/agents/plugin`
 * Client sends hello { accountId, token, backend }; Core attaches the session.
 *
 * `wss` must be created with `{ noServer: true }` and routed from a single
 * HTTP `upgrade` listener (two path-based WebSocketServers on one server
 * destroy each other's sockets).
 */
export function attachPluginGateway(opts: {
  billing?: import("../services/billing.js").BillingService;
  wss: WebSocketServer;
  db: Db;
  pluginSessions: PluginSessionHub;
  hub: SessionHub;
  voice: VoicePipeline;
}) {
  opts.pluginSessions.setHandlers({
    speak: async (accountId, text) => {
      const buddy = await getBuddyForAccount(opts.db, accountId);
      if (!buddy) return;
      const acc = (await opts.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1))[0];
      const persona = buddyToPersona(buddy, acc);
      // Job-done / proactive push: chime + ✓ + speak; queue if Stick asleep/offline.
      await speakToAccount({
        billing: opts.billing,
        hub: opts.hub,
        voice: opts.voice,
        accountId,
        persona,
        text,
        jobDone: true,
        db: opts.db,
        buddyId: buddy.id,
      });
    },
    caption: async (accountId, text) => {
      await invokeOpenClawNode(opts.hub, accountId, { command: "caption", text, accountId });
    },
    face: async (accountId, state) => {
      await invokeOpenClawNode(opts.hub, accountId, { command: "face", state, accountId });
    },
  });

  opts.wss.on("connection", (ws, req) => {
    const ip = abuseKey(
      floodKey(clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"])),
      req.headers["sec-fetch-site"],
    );
    ws.on("error", () => ws.terminate());
    let checking = false;
    const timer = setTimeout(() => {
      if (ws.readyState === ws.OPEN) {
        sendErr(ws, "hello_timeout", "Send hello within 10s");
        ws.close();
      }
    }, 10_000);

    ws.on("message", (data) => {
      if (abuse.retryAfter(ip)) return ws.terminate();
      if (checking) return;
      const raw = typeof data === "string" ? data : data.toString("utf8");
      const frame = parsePluginFrame(raw);
      if (!frame || frame.type !== "hello" || frame.v !== PLUGIN_PROTOCOL_V) {
        abuse.record(ip, "malformed", "plugin");
        sendErr(ws, "hello_required", "First frame must be hello");
        ws.close();
        return;
      }
      const backend = frame.backend;
      const accountId = typeof frame.accountId === "string" ? frame.accountId.trim() : "";
      const token = typeof frame.token === "string" ? frame.token.trim() : "";
      if ((backend !== "hermes" && backend !== "openclaw") || !accountId || !token) {
        abuse.record(ip, "malformed", "plugin");
        sendErr(ws, "invalid_hello", "backend, accountId, token required");
        ws.close();
        return;
      }
      checking = true;
      void (async () => {
        const acc = (await opts.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1))[0];
        if (!acc || acc.closedAt) {
          abuse.record(ip, "unauthorized", "plugin");
          sendErr(ws, "unauthorized", "Invalid credentials");
          ws.close();
          return;
        }
        const brain = accountBrain(acc);
        if (!brain.agentPairToken || !sameSecret(token, brain.agentPairToken)) {
          abuse.record(ip, "unauthorized", "plugin");
          sendErr(ws, "unauthorized", "Invalid credentials");
          ws.close();
          return;
        }
        if (ws.readyState !== ws.OPEN) return;
        clearTimeout(timer);
        opts.pluginSessions.attach(ws, accountId, backend, async () => {
          const [current] = await opts.db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
          if (!current || current.closedAt) return "revoked";
          const settings = accountBrain(current);
          if (!settings.agentPairToken || !sameSecret(token, settings.agentPairToken)) return "revoked";
          return inboundGate(settings, [backend]) ? "inactive" : "active";
        }, ip);
      })().catch(() => ws.terminate());
    });

    ws.on("close", () => clearTimeout(timer));
  });

  console.log(JSON.stringify({ msg: "plugin_gateway_listen", path: "/ws/agents/plugin" }));
}

function sendErr(ws: WebSocket, code: string, message: string) {
  try {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ v: PLUGIN_PROTOCOL_V, type: "error", code, message }));
    }
  } catch {
    /* ignore */
  }
}
