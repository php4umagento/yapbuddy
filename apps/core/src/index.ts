import { abuse, abuseKey, refuseUpgrade } from "./util/abuse.js";
import { listenForStickChanges } from "./gateway/stickPrivacy.js";
import { createStripe } from "./hosted/stripe.js";
import { sendBillingNotices } from "./hosted/notices.js";
import { maintainAccounts } from "./hosted/lifecycle.js";
import { serve } from "@hono/node-server";
import { assertAuthSafety, assertHostedBilling, assertHostedTurnstile, loadEnv } from "@yapbuddy/config";
import { createDb } from "./db/client.js";
import { createApi } from "./http/api.js";
import { attachGateway, isAppOrigin } from "./gateway/handler.js";
import { SessionHub } from "./gateway/sessions.js";
import { AccountService } from "./services/accounts.js";
import { purgeE2eAccounts, purgeSyntheticFirmwareReleases } from "./services/e2eAccounts.js";
import { BillingService } from "./services/billing.js";
import { ClientRegistry } from "./services/clients.js";
import { FirmwareService } from "./services/firmware.js";
import { MemoryService } from "./services/memory.js";
import { PluginRuntime } from "./plugins/runtime.js";
import { createVoicePipeline } from "./voice/factory.js";
import { WebSocketServer } from "ws";
import type { Server } from "node:http";

async function main() {
  const env = loadEnv();
  if (!env.BETTER_AUTH_SECRET) {
    if (env.ALLOW_DEV_LOGIN !== "1") {
      throw new Error("BETTER_AUTH_SECRET is required (min 32 chars) unless ALLOW_DEV_LOGIN=1");
    }
    process.env.BETTER_AUTH_SECRET = "dev-only-secret-change-me-32chars!!";
  }
  const resolved = loadEnv({
    ...process.env,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  });
  assertAuthSafety(resolved);
  assertHostedBilling(resolved);
  assertHostedTurnstile(resolved);

  const { configureLogging } = await import("./util/log.js");
  configureLogging({
    level: resolved.LOG_LEVEL,
    speech: resolved.LOG_SPEECH === "1",
  });

  const { db, sql } = createDb(resolved.DATABASE_URL);

  const clients = new ClientRegistry(db, {
    hosted: resolved.DEPLOY_MODE === "hosted",
    // Self-host owners can pair multiple devices. Hosted limits live in ClientRegistry.
  });
  const adminEmails = new Set(
    (resolved.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
  const accounts = new AccountService(db, clients, adminEmails, resolved.DEFAULT_CHARACTER_ID);
  // Desk / vitest leftovers: wipe on every local Core boot (ALLOW_DEV_LOGIN=1). Staging/prod leave them alone.
  if (resolved.ALLOW_DEV_LOGIN === "1") {
    const { deleted } = await purgeE2eAccounts(db, accounts);
    const fwDropped = await purgeSyntheticFirmwareReleases(db);
    if (deleted.length || fwDropped) {
      console.log(JSON.stringify({ msg: "purged_e2e_leftovers", accounts: deleted.length, firmwareRows: fwDropped }));
    }
  }
  const billing = new BillingService(db, resolved);
  const memory = new MemoryService(db);
  const { LedgerService } = await import("./services/ledger.js");
  const ledger = new LedgerService(db);
  const firmware = new FirmwareService(db, resolved);
  const plugins = new PluginRuntime(db, { serperApiKey: resolved.SERPER_API_KEY });
  const { AgentRuntime } = await import("./agents/runtime.js");
  const { PluginSessionHub } = await import("./agents/pluginSession.js");
  const pluginSessions = new PluginSessionHub();
  const agents = new AgentRuntime(resolved, { plugins: pluginSessions });
  const hub = new SessionHub();
  await listenForStickChanges(sql, hub);
  const { PairOfferHub } = await import("./gateway/pairOffers.js");
  const pairOffers = new PairOfferHub();
  const voice = createVoicePipeline(resolved);

  const { createBetterAuth } = await import("./auth/better-auth.js");
  const auth = createBetterAuth({ env: resolved, db, accounts });

  const { ProactiveService } = await import("./services/proactive.js");
  const proactive = new ProactiveService(db, hub, voice, memory, resolved.SERPER_API_KEY, billing);

  const { resolveHostedCapabilities } = await import("@yapbuddy/config");
  const hostedCapabilities = resolveHostedCapabilities(resolved);

  const { OwnerSettings } = await import("./services/selfhost.js");
  const owner = resolved.DEPLOY_MODE === "selfhosted" && resolved.ALLOW_DEV_LOGIN !== "1"
    ? new OwnerSettings(db, resolved, voice, agents) : undefined;
  await owner?.load();
  billing.owner = owner;
  const app = createApi({
    owner,
    env: resolved,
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
    pluginSessions,
  });

  const server = serve(
    {
      fetch: app.fetch,
      port: resolved.CORE_PORT,
      hostname: resolved.CORE_BIND_HOST,
    },
    (info) => {
      console.log(
        JSON.stringify({
          msg: "core_listen",
          host: resolved.CORE_BIND_HOST,
          port: info.port,
          mode: resolved.DEPLOY_MODE,
          hostedCapabilities,
          logLevel: resolved.LOG_LEVEL,
          telemetryMode: resolved.TELEMETRY_MODE,
        }),
      );
    },
  ) as unknown as Server;

  // One upgrade router — two path-based WebSocketServers on the same HTTP
  // server destroy each other's sockets after the 101 handshake.
  // Frames are small (Opus/PCM chunks, JSON control); the ws default is ~100 MB.
  const WS_MAX_PAYLOAD = 1024 * 1024;
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
  const pluginWss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
  /** Open sockets per client IP, so idle connections can't be hoarded (the rate limit only caps new ones). */
  const wsOpen = new Map<string, number>();
  const WS_MAX_PER_IP = 20;
  const WS_MAX_OPEN = 1000;
  let wsTotal = 0;
  let acceptingUpgrades = true;
  const { clientIp } = await import("./util/clientIp.js");
  const { FLOOD, floodKey, rateOk } = await import("./util/rateLimit.js");
  server.on("upgrade", (req, socket, head) => {
    if (!acceptingUpgrades) {
      refuseUpgrade(socket, "503 Service Unavailable");
      return;
    }
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/ws" || pathname === "/ws/agents/plugin") {
      const ip = floodKey(clientIp(req.socket.remoteAddress, req.headers["x-forwarded-for"]));
      // Sticks send "file://". Browsers send the page's origin, but not always Sec-Fetch-Site here.
      const origin = req.headers.origin;
      if (origin && !origin.startsWith("file:") &&
          !isAppOrigin(origin, resolved.APP_URL, resolved.NODE_ENV !== "production")) {
        req.headers["sec-fetch-site"] = "cross-site";
      }
      const banKey = abuseKey(ip, req.headers["sec-fetch-site"]);
      const retry = abuse.retryAfter(banKey);
      if (retry) {
        refuseUpgrade(socket, "429 Too Many Requests", `Retry-After: ${retry}\r\n`);
        return;
      }
      const { name, max, windowMs } = FLOOD.wsConnect;
      if (!rateOk(name, banKey, max, windowMs)) {
        abuse.record(banKey, "rate_limited", pathname === "/ws" ? "ws" : "plugin");
        refuseUpgrade(socket, "429 Too Many Requests");
        return;
      }
      if (wsTotal >= WS_MAX_OPEN || (wsOpen.get(ip) ?? 0) >= WS_MAX_PER_IP) {
        refuseUpgrade(socket, "429 Too Many Requests");
        return;
      }
      wsTotal++;
      wsOpen.set(ip, (wsOpen.get(ip) ?? 0) + 1);
      socket.once("close", () => {
        wsTotal--;
        const n = (wsOpen.get(ip) ?? 1) - 1;
        if (n <= 0) wsOpen.delete(ip);
        else wsOpen.set(ip, n);
      });
    }
    if (pathname === "/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      return;
    }
    if (pathname === "/ws/agents/plugin") {
      pluginWss.handleUpgrade(req, socket, head, (ws) => pluginWss.emit("connection", ws, req));
      return;
    }
    socket.destroy();
  });

  const { deliverPrivateAlerts } = await import("./gateway/independent.js");
  let polling = false;
  const alerts = resolved.INDEPENDENT_VOICE === "1" && billing.meteringEnabled()
    ? setInterval(async () => {
      if (polling) return;
      polling = true;
      try { await deliverPrivateAlerts({ db, billing, hub, voice }); }
      catch { console.error("private_alert_poll_failed"); }
      finally { polling = false; }
    }, 5000) : undefined;
  alerts?.unref();

  const stripe = createStripe(resolved);
  let maintaining = false;
  const maintenance = setInterval(async () => {
    if (!stripe || maintaining) return;
    maintaining = true;
    try {
      await maintainAccounts(db, stripe);
      await sendBillingNotices(db, resolved);
    }
    catch { console.error("billing_maintenance_failed"); }
    finally { maintaining = false; }
  }, 60_000);
  maintenance.unref();
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(maintenance);
    clearInterval(alerts);
    acceptingUpgrades = false;
    console.log(JSON.stringify({ msg: "core_shutdown", signal }));
    for (const ws of wss.clients) {
      try {
        ws.close(1001, "server restart");
      } catch {
        /* ignore */
      }
    }
    for (const ws of pluginWss.clients) {
      try {
        ws.close(1001, "server restart");
      } catch {
        /* ignore */
      }
    }
    wss.close();
    pluginWss.close();
    server.close(() => {
      process.exit(0);
    });
    // Hard exit if drain stalls (Docker stop_grace_period is ~15s).
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  attachGateway({
    wss,
    db,
    env: resolved,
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
    pluginSessions,
    proactive,
    auth,
  });

  // Hermes / OpenClaw YapBuddy plugins dial out here (Telegram-style).
  const { attachPluginGateway } = await import("./agents/pluginGateway.js");
  attachPluginGateway({
    billing,
    wss: pluginWss,
    db,
    pluginSessions,
    hub,
    voice,
  });

  if (resolved.PROACTIVE_SCHEDULER !== "0") {
    try {
      const { startProactiveScheduler } = await import("./jobs/scheduler.js");
      startProactiveScheduler({
        env: resolved,
        proactive,
        onTick: async () => {
          const n = await ledger.pruneExpired();
          if (n > 0) console.log(JSON.stringify({ msg: "ledger_pruned", deleted: n }));
        },
      });
      console.log(JSON.stringify({ msg: "proactive_scheduler_on", everyMin: 30 }));
    } catch (err) {
      console.warn(JSON.stringify({ msg: "proactive_scheduler_skipped", error: String(err) }));
    }
  }

  if (resolved.HERMES_BASE_URL || resolved.OPENCLAW_GATEWAY_URL || resolved.PIPEDREAM_CLIENT_ID) {
    void import("./agents/legacyEnvSeed.js")
      .then(({ seedLegacyAgentEnv }) => seedLegacyAgentEnv(db, resolved))
      .then((seeded) =>
        console.warn(
          JSON.stringify({
            msg: "legacy_agent_env_deprecated",
            hint: "HERMES_* / OPENCLAW_* / PIPEDREAM_* belong on Account settings, not Core .env",
            seeded,
          }),
        ),
      )
      .catch((err) => console.warn(JSON.stringify({ msg: "legacy_agent_env_seed_failed", error: String(err) })));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
