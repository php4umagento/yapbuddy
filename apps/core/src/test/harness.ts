import { listenForStickChanges } from "../gateway/stickPrivacy.js";
/**
 * In-process Core (HTTP + /ws) for gateway client integration tests.
 * Requires DATABASE_URL pointing at a reachable Postgres.
 */
import { serve } from "@hono/node-server";
import { loadEnv } from "@yapbuddy/config";
import { randomBytes } from "node:crypto";
import { PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH } from "@yapbuddy/protocol";
import type { Server } from "node:http";
import { WebSocketServer } from "ws";
import { createDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { attachGateway } from "../gateway/handler.js";
import { SessionHub } from "../gateway/sessions.js";
import { createApi } from "../http/api.js";
import { AccountService } from "../services/accounts.js";
import { BillingService } from "../services/billing.js";
import { ClientRegistry } from "../services/clients.js";
import { FirmwareService } from "../services/firmware.js";
import { LedgerService } from "../services/ledger.js";
import { MemoryService } from "../services/memory.js";
import { PluginRuntime } from "../plugins/runtime.js";
import { createVoicePipeline } from "../voice/factory.js";

export type TestCore = {
  httpBase: string;
  wsUrl: string;
  hub: SessionHub;
  firmware: FirmwareService;
  billing: BillingService;
  voice: ReturnType<typeof createVoicePipeline>;
  proactive: import("../services/proactive.js").ProactiveService;
  pollAlerts: (now?: Date) => Promise<void>;
  stop: () => Promise<void>;
};

export function testPairingCode(): string {
  return Array.from(randomBytes(PAIRING_CODE_LENGTH), byte => PAIRING_CODE_ALPHABET[byte & 31]).join("");
}

export function integrationDbUrl(): string | null {
  return process.env.DATABASE_URL?.trim() || null;
}

export async function startTestCore(
  overrides: Partial<NodeJS.ProcessEnv> = {},
): Promise<TestCore> {
  const databaseUrl = integrationDbUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL required for startTestCore");
  }

  process.env.VOICE_MOCK = "1";
  process.env.PROACTIVE_SCHEDULER = "0";
  if (overrides.ALLOW_DEV_LOGIN === undefined) {
    process.env.ALLOW_DEV_LOGIN = "1";
  }
  if (!process.env.BETTER_AUTH_SECRET) {
    process.env.BETTER_AUTH_SECRET = "test-only-secret-change-me-32chars!";
  }
  process.env.DATABASE_URL = databaseUrl;
  Object.assign(process.env, overrides);

  await runMigrations(databaseUrl);

  const env = loadEnv({
    ...process.env,
    ...overrides,
    DATABASE_URL: databaseUrl,
    CORE_PORT: "0",
    CORE_BIND_HOST: "127.0.0.1",
    DEPLOY_MODE: overrides.DEPLOY_MODE ?? "selfhosted",
    VOICE_MOCK: "1",
    OPENAI_API_KEY: "",
    DEEPGRAM_API_KEY: "",
    ELEVENLABS_API_KEY: "",
    CARTESIA_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    SERPER_API_KEY: "",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  });

  const { db, sql } = createDb(databaseUrl);
  const clients = new ClientRegistry(db);
  const accounts = new AccountService(db, clients, new Set());
  const billing = new BillingService(db, env);
  const memory = new MemoryService(db);
  const ledger = new LedgerService(db);
  const firmware = new FirmwareService(db, env);
  const plugins = new PluginRuntime(db, {});
  const { AgentRuntime } = await import("../agents/runtime.js");
  const agents = new AgentRuntime(env);
  const hub = new SessionHub();
  const { PairOfferHub } = await import("../gateway/pairOffers.js");
  const pairOffers = new PairOfferHub();
  await listenForStickChanges(sql, hub);
  const voice = createVoicePipeline(env, { forceMock: true });
  const { createBetterAuth } = await import("../auth/better-auth.js");
  const auth = createBetterAuth({ env, db, accounts });
  const { ProactiveService } = await import("../services/proactive.js");
  const proactive = new ProactiveService(db, hub, voice, memory, undefined, billing);

  const app = createApi({
    env,
    db,
    accounts,
    billing,
    clients,
    firmware,
    plugins,
    hub,
    pairOffers,
    proactive,
    auth,
    agents,
    voice,
    memory,
    ledger,
  });

  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }) as unknown as Server;

  await new Promise<void>((resolve) => {
    if (server.listening) resolve();
    else server.once("listening", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no listen address");
  const port = addr.port;
  const wss = new WebSocketServer({ server, path: "/ws" });
  attachGateway({
    wss,
    db,
    env,
    voice,
    hub,
    pairOffers,
    clients,
    accounts,
    memory,
    ledger,
    firmware,
    plugins,
    billing,
    agents,
    proactive,
    auth,
  });

  return {
    httpBase: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    hub,
    firmware, billing, voice, proactive,
    pollAlerts: async now => {
      const { deliverPrivateAlerts } = await import("../gateway/independent.js");
      await deliverPrivateAlerts({ db, hub, voice, billing }, now);
    },
    stop: async () => {
      await new Promise<void>((resolve, reject) => {
        wss.close((err) => (err ? reject(err) : resolve()));
      });
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await sql.end({ timeout: 5 });
    },
  };
}
