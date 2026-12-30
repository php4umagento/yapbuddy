import { guardApi } from "./abuse.js";
import { abuse, abuseKey } from "../util/abuse.js";
import { configureDevice, deviceSettingsSchema, ownerProfiles, ownerSettings, profileSettings } from "../services/devicePrivacy.js";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";
import { resolveHostedCapabilities, type Env } from "@yapbuddy/config";
import type { Db } from "../db/client.js";
import { AccountService, AGE_ATTESTATION_VERSION } from "../services/accounts.js";
import { BillingService } from "../services/billing.js";
import { ClientRegistry } from "../services/clients.js";
import { isE2eAccountEmail, purgeE2eAccounts } from "../services/e2eAccounts.js";
import { FirmwareService } from "../services/firmware.js";
import {
  getBuddyForAccount,
  updateClientPersona,
  assignCharacterById,
  buddyToPersona,
  accountBrain,
  backendConfigured,
  getAccountBrain,
  setAccountBrain,
  BrainPatchError,
  type AccountBrain,
} from "../services/persona.js";
import { createHash, timingSafeEqual } from "node:crypto";
import type { AgentProviderId } from "../agents/types.js";
import { inboundGate } from "../agents/providerGate.js";
import {
  CHARACTER_CATALOG,
  resolveCatalogId,
  resolveCharacterId,
} from "../services/characters.js";
import { PluginRuntime } from "../plugins/runtime.js";
import { SessionHub } from "../gateway/sessions.js";
import {
  PROTOCOL_VERSION,
  uiLocaleSchema,
  personaSchema,
  pairingCodeSchema,
  brainBackendSchema,
  brainDirectionSchema,
  defaultBrainDirection,
  DEFAULT_DEVICE_MODEL,
  deviceModelSchema,
  normalizeDeviceModel,
} from "@yapbuddy/protocol";
import { creditOutage, IncidentConflictError, previewOutage, type OutageIncident } from "../hosted/credits.js";
import { requestDeletion } from "../hosted/lifecycle.js";
import { plans } from "../hosted/plans.js";
import { eq, lt } from "drizzle-orm";
import { accounts, buddies, clients as deviceTable, memoryTurns, webhookDeliveries } from "../db/schema.js";
import type { ProactiveService } from "../services/proactive.js";
import {
  shouldSendProactive,
} from "../jobs/proactive.js";
import type { YapBuddyAuth } from "../auth/better-auth.js";
import {
  ALREADY_SUBSCRIBED,
  createCheckoutSession,
  createPortalSession,
  createStripe,
  handleStripeWebhook,
} from "../hosted/stripe.js";
import type { AgentRuntime } from "../agents/runtime.js";
import { invokeOpenClawNode, openClawNodeDescriptor } from "../agents/openclaw.js";
import type { VoicePipeline } from "../voice/pipeline.js";
import { createAdminGate } from "./admin-auth.js";
import { pushSpeakToStick } from "../services/stickPush.js";
import { composeJokeNudge, stickNudgeLine, type StickNudgeKind } from "../jobs/stickNudge.js";
import { characterSwitchLine } from "../jobs/characterSwitch.js";

import { verifyOtaDownload } from "../services/otaSign.js";
import { deliverStickFirmwareOffer } from "../services/stickPush.js";
import { s3GetObject } from "../services/s3fetch.js";
import { getConnInfo } from "@hono/node-server/conninfo";
import { clientIp } from "../util/clientIp.js";
import { hostedGeoDenied, trustedCountryFromHeaders } from "../services/geoDeny.js";
import {
  interestsFromDb,
  listWaitlist,
  normalizeWaitlistInput,
  unsubscribeWaitlist,
  upsertWaitlist,
  waitlistRateOk,
  ensureWaitlistToken,
  resubscribeWaitlist,
} from "../services/waitlist.js";
import {
  isSupportTopic,
  sendSupportReportEmail,
  sendWaitlistConfirmEmail,
  syncWaitlistToResend,
} from "../auth/mail.js";
import { FLOOD, floodKey, rateOk } from "../util/rateLimit.js";
import { verifyTurnstileToken } from "../auth/turnstile.js";

/** Same field schemas persona.set validates against. */
const personaPatchSchema = personaSchema
  .pick({
    tone: true,
    softMode: true,
    proactivePerDay: true,
    quietHours: true,
    homeCity: true,
    uiTheme: true,
    uiBg: true,
  })
  .partial();

/** Client IP from the TCP peer plus X-Forwarded-For (no other header sets x-real-ip, so it is not used). */
function requestIp(c: Context): string {
  let peer: string | undefined;
  try {
    peer = getConnInfo(c).remote.address;
  } catch {
    /* no socket (unit tests via app.request) */
  }
  return clientIp(peer, c.req.header("x-forwarded-for"));
}

function requestFloodIp(c: Context): string {
  return floodKey(requestIp(c));
}

function requestAbuseKey(c: Context): string {
  return abuseKey(requestFloodIp(c), c.req.header("sec-fetch-site"));
}

const outageBody = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{3,100}$/),
  start: z.string(),
  end: z.string(),
  affected: z.array(z.string().min(1).max(99)).min(1).max(500).optional(),
  scope: z.literal("all_paid_accounts").optional(),
  dryRun: z.boolean().optional(),
  verified: z.boolean().optional(),
}).strict();
const outageTimestamp = z.string().datetime({ offset: true });

export function createApi(deps: {
  owner?: import("../services/selfhost.js").OwnerSettings;
  env: Env;
  db: Db;
  accounts: AccountService;
  billing: BillingService;
  clients: ClientRegistry;
  firmware: FirmwareService;
  plugins: PluginRuntime;
  hub: SessionHub;
  pairOffers?: import("../gateway/pairOffers.js").PairOfferHub;
  proactive?: ProactiveService;
  auth?: YapBuddyAuth;
  agents?: AgentRuntime;
  voice?: VoicePipeline;
  memory?: import("../services/memory.js").MemoryService;
  ledger?: import("../services/ledger.js").LedgerService;
  /** Hermes/OpenClaw outbound plugin sessions (optional until gateway attaches). */
  pluginSessions?: import("../agents/pluginSession.js").PluginSessionHub;
}) {
  const app = new Hono();
  const { requireAdmin, breakGlassOk } = createAdminGate(deps);

  const getLedger = async () =>
    deps.ledger ?? new (await import("../services/ledger.js")).LedgerService(deps.db);
  app.use(
    "*",
    cors({
      origin: deps.env.NODE_ENV === "production" ? [deps.env.APP_URL] : [deps.env.APP_URL, "http://localhost:3010", "http://127.0.0.1:3010"],
      credentials: true,
    }),
  );

  app.use("/api/*", guardApi(requestAbuseKey));

  // Every /api body is small JSON; refuse anything larger before it is read.
  app.use("/api/*", bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: "payload_too_large" }, 413) }));

  /** Per-IP flood guard for /api/* (health + signed OTA + Stripe webhook exempt). */
  app.use("/api/*", async (c, next) => {
    const path = new URL(c.req.url).pathname;
    if (path === "/api/ota/bin" || path === "/api/billing/stripe-webhook") {
      return next();
    }
    const ip = requestAbuseKey(c);
    const { name, max, windowMs } = FLOOD.httpApi;
    if (!rateOk(name, ip, max, windowMs)) {
      abuse.record(ip, "rate_limited", "http");
      return c.json({ error: "rate_limited" }, 429);
    }
    if (
      hostedGeoDenied(
        deps.env.DEPLOY_MODE,
        trustedCountryFromHeaders({
          "cf-ipcountry": c.req.header("cf-ipcountry"),
          "x-yb-geo-edge": c.req.header("x-yb-geo-edge"),
        }),
      )
    ) {
      const geoOpen =
        path === "/api/waitlist" ||
        path === "/api/waitlist/unsubscribe" ||
        path === "/api/waitlist/resubscribe" ||
        path === "/api/config/public" ||
        // Host deploy curls Caddy on 127.0.0.1 and never sees the Cloudflare hop.
        (path.startsWith("/api/admin/") && breakGlassOk(c));
      if (!geoOpen) return c.json({ error: "geo_restricted" }, 451);
    }
    const authish =
      path.startsWith("/api/auth/") ||
      path === "/api/auth/selfhost/bootstrap" ||
      path === "/api/waitlist" ||
      path === "/api/waitlist/unsubscribe" ||
      path === "/api/waitlist/resubscribe";
    if (authish) {
      const a = FLOOD.httpAuth;
      if (!rateOk(a.name, ip, a.max, a.windowMs)) {
        abuse.record(ip, "rate_limited", "http");
        return c.json({ error: "rate_limited" }, 429);
      }
    }
    const mutate =
      path.endsWith("/nudge") ||
      path === "/api/billing/checkout" ||
      path === "/api/billing/portal" ||
      path.endsWith("/push-ota") ||
      path.endsWith("/claim-code");
    if (mutate && (c.req.method === "POST" || c.req.method === "PUT" || c.req.method === "DELETE")) {
      const m = FLOOD.httpMutate;
      if (!rateOk(m.name, ip, m.max, m.windowMs)) {
        abuse.record(ip, "rate_limited", "http");
        return c.json({ error: "rate_limited" }, 429);
      }
    }
    return next();
  });

  /**
   * Who is calling: the Better Auth session (magic link), or, with ALLOW_DEV_LOGIN=1 only,
   * the plain email in x-yapbuddy-token. null = not signed in.
   */
  async function requestEmail(c: { req: { raw: Request; header: (k: string) => string | undefined } }) {
    if (deps.auth) {
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
      if (session?.user?.email) return session.user.email.toLowerCase();
    }
    if (deps.env.ALLOW_DEV_LOGIN === "1") return c.req.header("x-yapbuddy-token") || "dev@localhost";
    return null;
  }

  app.use("/api/owner/*", async (c, next) => {
    if (!deps.owner || !deps.auth) return c.json({ error: "unavailable" }, 404);
    if (c.req.method !== "GET" && c.req.header("origin") !== deps.env.APP_URL) return c.json({ error: "origin" }, 403);
    if (!await requestEmail(c)) return c.json({ error: "login_required" }, 401);
    const denied = await requireAdmin(c);
    if (denied) return denied;
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.get("/api/owner/server", async c => c.json(await deps.owner!.status()));
  app.patch("/api/owner/server", async c => {
    const { changes } = await import("../services/selfhost.js");
    const input = changes.safeParse(await c.req.json().catch(() => null));
    if (!input.success || (input.data.keys && (deps.env.LOCAL_AI_URL || deps.env.VOICE_MOCK === "1"))) {
      return c.json({ error: "invalid_settings" }, 400);
    }
    await deps.owner!.save(input.data);
    return c.json(await deps.owner!.status());
  });
  app.post("/api/owner/test", async c => {
    if (!deps.owner!.enabled() || !deps.voice) return c.json({ error: "voice_unavailable" }, 409);
    return c.json(await deps.voice.checkProviders());
  });

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/internal/storage-health", async (c) => {
    const { sql } = await import("drizzle-orm");
    try {
      await deps.db.execute(sql`SELECT 1`);
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });
  app.get("/readyz", (c) =>
    c.json({
      ok: true,
      deployMode: deps.env.DEPLOY_MODE,
      hostedCapabilities: resolveHostedCapabilities(deps.env),
    }),
  );

  /**
   * Public waitlist — honeypot + IP rate limit; upsert by email; Resend/SMTP confirm.
   * Body: { email, interests[], source, sourceOther?, locale?, consent, age17, website? }
   */
  app.post("/api/waitlist", async (c) => {
    const ip = requestIp(c);
    if (!waitlistRateOk(ip)) return c.json({ error: "rate_limited" }, 429);

    const body = await c.req.json<{
      email?: string;
      interests?: string[];
      source?: string;
      sourceOther?: string;
      locale?: string;
      consent?: boolean;
      /** ADR 0011 — must be true. */
      age17?: boolean;
      /** Honeypot — must be empty / absent. */
      website?: string;
    }>().catch(() => null);
    if (!body) return c.json({ error: "invalid_json" }, 400);
    if (body.website) return c.json({ ok: true }); // bots

    const normalized = normalizeWaitlistInput({
      email: body.email ?? "",
      interests: Array.isArray(body.interests) ? body.interests : [],
      source: body.source ?? "",
      sourceOther: body.sourceOther,
      locale: body.locale,
      consented: Boolean(body.consent),
      ageAttested: Boolean(body.age17),
    });
    if (!normalized.ok) return c.json({ error: normalized.error }, 400);

    const saved = await upsertWaitlist(deps.db, normalized);
    const row = await ensureWaitlistToken(deps.db, saved.row);
    const created = saved.created;
    const interests = interestsFromDb(row.interests);

    const mailLocale =
      row.locale === "pl" || row.locale === "fr" || row.locale === "es" || row.locale === "hi"
        ? row.locale
        : "en";
    const unsubToken = row.unsubscribeToken ?? "";
    if (!unsubToken) return c.json({ error: "token_missing" }, 500);
    const base = deps.env.APP_URL.replace(/\/$/, "");
    const unsubscribeUrl = `${base}/waitlist/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
    const resubscribeUrl = row.unsubscribedAt
      ? `${base}/waitlist/resubscribe?token=${encodeURIComponent(unsubToken)}`
      : undefined;
    void sendWaitlistConfirmEmail(deps.env, {
      to: row.email,
      locale: mailLocale,
      interests,
      unsubscribeUrl,
      resubscribeUrl,
    }).catch((err) => console.warn(JSON.stringify({ msg: "waitlist_email_failed", err: String(err) })));

    void syncWaitlistToResend(deps.env, {
      email: row.email,
      locale: row.locale,
      interests,
      unsubscribed: Boolean(row.unsubscribedAt),
    }).catch(() => undefined);

    return c.json({ ok: true, created, email: row.email });
  });

  app.post("/api/waitlist/unsubscribe", async (c) => {
    const body = await c.req.json<{ token?: string }>().catch(() => null);
    const token = body?.token?.trim() ?? "";
    const row = await unsubscribeWaitlist(deps.db, token);
    if (!row) return c.json({ error: "invalid_token" }, 400);
    void syncWaitlistToResend(deps.env, {
      email: row.email,
      locale: row.locale,
      interests: interestsFromDb(row.interests),
      unsubscribed: true,
    }).catch(() => undefined);
    return c.json({ ok: true });
  });

  app.post("/api/waitlist/resubscribe", async (c) => {
    const body = await c.req.json<{ token?: string }>().catch(() => null);
    const token = body?.token?.trim() ?? "";
    const row = await resubscribeWaitlist(deps.db, token);
    if (!row) return c.json({ error: "invalid_token" }, 400);
    void syncWaitlistToResend(deps.env, {
      email: row.email,
      locale: row.locale,
      interests: interestsFromDb(row.interests),
      unsubscribed: false,
    }).catch(() => undefined);
    return c.json({ ok: true });
  });

  /**
   * Stick OTA download — HMAC query (no session). Core streams the bin from MinIO.
   * Offer URL comes from FirmwareService.signedDownloadUrl (replaces ?sig=dev).
   */
  app.get("/api/ota/bin", async (c) => {
    const version = c.req.query("version")?.trim() ?? "";
    const exp = Number(c.req.query("exp") ?? 0);
    const sig = c.req.query("sig")?.trim() ?? "";
    // Legacy URLs (pre multi-device) omit deviceModel and were signed without it: stick-s3 only.
    const rawModel = c.req.query("deviceModel")?.trim();
    const signedModel = rawModel ? deviceModelSchema.safeParse(rawModel) : null;
    if (signedModel && !signedModel.success) return c.json({ error: "forbidden" }, 403);
    if (
      !verifyOtaDownload({
        secret: deps.firmware.otaSecret(),
        version,
        exp,
        sig,
        deviceModel: signedModel?.data,
      })
    ) {
      return c.json({ error: "forbidden" }, 403);
    }
    const release = await deps.firmware.getByVersion(
      signedModel?.data ?? DEFAULT_DEVICE_MODEL,
      version,
    );
    if (!release) return c.json({ error: "not_found" }, 404);
    const obj = await s3GetObject({
      endpoint: deps.env.S3_ENDPOINT,
      bucket: deps.env.S3_BUCKET,
      key: release.objectKey,
      accessKey: deps.env.S3_ACCESS_KEY,
      secretKey: deps.env.S3_SECRET_KEY,
    });
    if (!obj.ok) {
      console.warn(JSON.stringify({ msg: "ota_bin_s3_miss", version, status: obj.status }));
      return c.json({ error: "storage" }, 502);
    }
    if (obj.body.length !== release.size) {
      console.warn(
        JSON.stringify({
          msg: "ota_bin_size_mismatch",
          version,
          expected: release.size,
          got: obj.body.length,
        }),
      );
    }
    return new Response(obj.body, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(obj.body.length),
        "cache-control": "no-store",
      },
    });
  });

  async function hostedTurnstileDenied(c: Context) {
    if (deps.env.DEPLOY_MODE !== "hosted" || !deps.env.TURNSTILE_SECRET_KEY) return null;
    const token = c.req.header("x-turnstile-token")?.trim() ?? "";
    if (!token) return c.json({ error: "turnstile_required" }, 403);
    const ok = await verifyTurnstileToken({
      secret: deps.env.TURNSTILE_SECRET_KEY,
      token,
      ip: requestIp(c),
    });
    if (!ok) return c.json({ error: "turnstile_failed" }, 403);
    return null;
  }

  // Register before Better Auth's `/api/auth/*` handler — otherwise these 404.
  app.post("/api/auth/dev-login", async (c) => {
    if (deps.env.ALLOW_DEV_LOGIN !== "1") {
      return c.json({ error: "dev_login_disabled" }, 403);
    }
    const blocked = await hostedTurnstileDenied(c);
    if (blocked) return blocked;
    const body = await c.req.json<{ email?: string }>();
    const email = body.email || "dev@localhost";
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    return c.json({
      accountId: account.id,
      email: account.email,
      buddy: buddyToPersona(buddy),
      token: email,
    });
  });

  /**
   * Self-host one-shot owner create: OWNER_BOOTSTRAP_TOKEN + email + password.
   * Public sign-up stays disabled; only this path may create the first account.
   * Serialized with pg_advisory_xact_lock to close parallel bootstrap races.
   */
  app.post("/api/auth/selfhost/bootstrap", async (c) => {
    const { selfHostLocked, accountCount, bootstrapTokenOk, validateOwnerEmail, validateOwnerPassword } =
      await import("../auth/selfhost.js");
    const { sql } = await import("drizzle-orm");
    if (!selfHostLocked(deps.env)) return c.json({ error: "not_selfhost" }, 403);
    if (!deps.auth) return c.json({ error: "auth_unavailable" }, 503);

    const body = z.object({ email: z.string(), password: z.string(), token: z.string() })
      .safeParse(await c.req.json().catch(() => null)).data;
    if (!body) return c.json({ error: "invalid_json" }, 400);
    const email = validateOwnerEmail(body.email ?? "");
    if (!email) return c.json({ error: "invalid_email" }, 400);
    const pwCheck = validateOwnerPassword(body.password ?? "");
    if (pwCheck === "too_short") return c.json({ error: "password_too_short" }, 400);
    if (pwCheck === "too_long") return c.json({ error: "password_too_long" }, 400);
    if (!deps.env.OWNER_BOOTSTRAP_TOKEN?.trim()) {
      return c.json({ error: "bootstrap_token_required" }, 503);
    }
    if (!bootstrapTokenOk(deps.env, body.token ?? "")) return c.json({ error: "bad_token" }, 401);

    const password = body.password;
    try {
      return await deps.db.transaction(async (tx) => {
        // Arbitrary fixed key — serializes all self-host bootstrap attempts.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(87231401)`);
        if ((await accountCount(tx as unknown as typeof deps.db)) > 0) {
          return c.json({ error: "already_bootstrapped" }, 409);
        }
        const fingerprint = createHash("sha256").update(body.token.trim()).digest("hex");
        if (deps.owner) {
          const taken = await tx.execute(sql`SELECT singleton FROM selfhost_settings WHERE used_bootstrap=${fingerprint}`);
          if (taken.length) return c.json({ error: "rotate_bootstrap_token" }, 409);
        }
        const signedUp = await deps.auth!.api.signUpEmail({
          body: {
            email,
            password,
            name: email.split("@")[0] || "owner",
          },
          headers: c.req.raw.headers,
          asResponse: true,
        });
        if (!signedUp.ok) return c.json({ error: "create_failed" }, 400);
        if (deps.owner) await tx.execute(sql`UPDATE selfhost_settings SET used_bootstrap=${fingerprint}`);
        // Product account + admin (hook also runs on user create).
        const { account, buddy } = await deps.accounts.ensureAccount(email);
        if (account.role !== "admin") {
          await tx.update(accounts).set({ role: "admin" }).where(eq(accounts.id, account.id));
        }
        const data = {
          ok: true as const,
          accountId: account.id,
          email: account.email,
          buddy: buddyToPersona(buddy),
        };
        if (signedUp instanceof Response) {
          const headers = new Headers(signedUp.headers);
          headers.set("content-type", "application/json");
          return new Response(JSON.stringify(data), { status: 200, headers });
        }
        return c.json(data);
      });
    } catch (err) {
      console.warn(JSON.stringify({ msg: "selfhost_bootstrap_failed", error: String(err) }));
      return c.json({ error: "create_failed" }, 500);
    }
  });

  app.post("/api/auth/sign-in/magic-link", async (c) => {
    const blocked = await hostedTurnstileDenied(c);
    if (blocked) return blocked;
    if (!deps.auth) return c.json({ error: "auth_unavailable" }, 503);
    return deps.auth.handler(c.req.raw);
  });

  if (deps.auth) {
    app.on(["POST", "GET"], "/api/auth/*", async (c) => {
      const { selfHostLocked } = await import("../auth/selfhost.js");
      const path = new URL(c.req.url).pathname;
      if (
        selfHostLocked(deps.env) &&
        c.req.method === "POST" &&
        (path.endsWith("/sign-up/email") || path.endsWith("/sign-up/email/"))
      ) {
        return c.json({ error: "signup_disabled" }, 403);
      }
      if (
        c.req.method === "POST" &&
        (path.endsWith("/sign-in/magic-link") || path.endsWith("/sign-in/magic-link/"))
      ) {
        const blocked = await hostedTurnstileDenied(c);
        if (blocked) return blocked;
      }
      return deps.auth!.handler(c.req.raw);
    });
  }

  /** In-panel support report — email ops (or log when no inbox configured). */
  app.post("/api/support/report", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const bucket = FLOOD.supportReport;
    if (!rateOk(bucket.name, `account:${account.id}`, bucket.max, bucket.windowMs)) {
      return c.json({ error: "rate_limited" }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as {
      topic?: string;
      description?: string;
      replyEmail?: string;
      clientId?: string;
      browser?: string;
      website?: string; // honeypot
    } | null;
    if (!body) return c.json({ error: "bad_request" }, 400);
    // Bots fill hidden "website" — accept silently so they don't retry.
    if (typeof body.website === "string" && body.website.trim()) {
      return c.json({ ok: true });
    }

    const topicRaw = typeof body.topic === "string" ? body.topic.trim() : "";
    if (!isSupportTopic(topicRaw)) return c.json({ error: "invalid_topic" }, 400);
    const description =
      typeof body.description === "string" ? body.description.trim().slice(0, 4000) : "";
    if (description.length < 8) return c.json({ error: "description_required" }, 400);

    const replyEmailRaw =
      typeof body.replyEmail === "string" ? body.replyEmail.trim().slice(0, 200) : "";
    const replyTo = replyEmailRaw.includes("@") ? replyEmailRaw : email;

    let hardwareId: string | null = null;
    let firmwareVersion: string | null = null;
    let deviceModel: string | null = null;
    let clientName: string | null = null;
    let clientOnline: boolean | null = null;
    const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
    if (clientId) {
      const row = await deps.clients.get(account.id, clientId);
      if (row && row.kind === "stick") {
        hardwareId = row.hardwareId ?? null;
        firmwareVersion = row.firmwareVersion ?? null;
        deviceModel = row.deviceModel ? normalizeDeviceModel(row.deviceModel) : null;
        clientName = row.name ?? null;
        clientOnline = deps.hub.onlineClients(account.id).includes(row.id);
      }
    }

    const browser =
      typeof body.browser === "string" ? body.browser.trim().slice(0, 240) || null : null;

    try {
      const delivery = await sendSupportReportEmail(deps.env, {
        topic: topicRaw,
        description,
        replyTo,
        accountEmail: email,
        accountId: account.id,
        deployMode: deps.env.DEPLOY_MODE,
        hardwareId,
        firmwareVersion,
        deviceModel,
        clientName,
        clientOnline,
        browser,
      });
      return c.json({ ok: true, delivery });
    } catch (e) {
      console.error(
        JSON.stringify({
          msg: "support_report_failed",
          accountId: account.id,
          err: e instanceof Error ? e.message : String(e),
        }),
      );
      return c.json({ error: "send_failed" }, 502);
    }
  });

  app.get("/api/clients", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const list = await deps.clients.list(account.id);
    const online = new Set(deps.hub.onlineClients(account.id));
    const models = new Set<string>([DEFAULT_DEVICE_MODEL]);
    for (const cl of list) if (cl.kind === "stick") models.add(normalizeDeviceModel(cl.deviceModel));
    const firmwareByModel: Record<
      string,
      {
        latestFirmware: { version: string; channel: string } | null;
        firmwareReleases: Array<{ version: string; size: number; active: boolean }>;
      }
    > = {};
    for (const model of models) {
      const latest = await deps.firmware.getActiveStable(model);
      const releases = await deps.firmware.listStable(model, 24);
      firmwareByModel[model] = {
        latestFirmware: latest ? { version: latest.version, channel: latest.channel } : null,
        firmwareReleases: releases.map((r) => ({
          version: r.version,
          size: r.size,
          active: r.active,
        })),
      };
    }
    const fallback = firmwareByModel[DEFAULT_DEVICE_MODEL]!;
    const hasSticks = list.some(cl => cl.kind === "stick");
    const profiles = hasSticks ? await ownerProfiles(deps.db, account.id) : new Map<string, never>();
    const controls = hasSticks && deps.env.INDEPENDENT_VOICE === "1" && deps.billing.meteringEnabled();
    return c.json({
      /** Default model (stick-s3) — kept for older web builds; prefer firmwareByModel. */
      latestFirmware: fallback.latestFirmware,
      firmwareReleases: fallback.firmwareReleases,
      firmwareByModel,
      clients: list.map((cl) => ({
        ...cl,
        deviceTokenHash: undefined,
        independent: profiles.has(cl.id),
        memorySettings: controls && cl.kind === "stick" && cl.status === "active" &&
          (account.billingTier === "plus" || profiles.has(cl.id))
          ? ownerSettings(cl, profiles.get(cl.id)) : undefined,
        monthlyUsed: cl.usagePeriod === account.periodStart ? cl.monthlyUsed : 0,
        hostedLimits: deps.billing.meteringEnabled(),
        preferred: account.preferredDevice === cl.id,
        plus: account.billingTier === "plus",
        deviceModel: cl.kind === "stick" ? normalizeDeviceModel(cl.deviceModel) : cl.deviceModel,
        online: online.has(cl.id),
      })),
    });
  });

  app.patch("/api/clients/:id/memory", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    if (deps.env.INDEPENDENT_VOICE !== "1" || !deps.billing.meteringEnabled())
      return c.json({ error: "independent_unavailable" }, 403);
    const parsed = deviceSettingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_device_settings" }, 400);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    try {
      await configureDevice(deps.db, deps.hub, account.id, clientId, parsed.data);
      return c.json({ ok: true });
    } catch (err) {
      const error = err instanceof Error ? err.message : "";
      if (error === "device_unavailable") return c.json({ error }, 404);
      if (error === "settings_changed") return c.json({ error }, 409);
      if (error === "age_attestation_required" || error === "subscription_required")
        return c.json({ error }, 403);
      throw err;
    }
  });

  app.patch("/api/clients/:id/allowance", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    if (!deps.billing.meteringEnabled()) return c.json({ error: "hosted_only" }, 403);
    const { account } = await deps.accounts.ensureAccount(email);
    const device = await deps.clients.get(account.id, c.req.param("id"));
    if (!device || device.kind !== "stick" || device.status !== "active") return c.json({ error: "not_found" }, 404);
    const body = await c.req.json<{ limit?: number | null; preferred?: boolean }>();
    if (body.preferred === true && account.billingTier === "plus") {
      await deps.db.update(accounts).set({ preferredDevice: device.id }).where(eq(accounts.id,account.id));
    } else {
      const limit = body.limit;
      if (limit !== null && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0 || limit > 650)) {
        return c.json({ error: "invalid_limit" }, 400);
      }
      await deps.db.update(deviceTable).set({ monthlyLimit: limit }).where(eq(deviceTable.id, device.id));
    }
    return c.json({ ok: true });
  });

  /** Alternate: user types Stick-displayed code into web — create challenge with that code */
  app.post("/api/clients/claim-code", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<{ code: string; hardwareId?: string }>();
    const code = pairingCodeSchema.safeParse(body?.code);
    if (!code.success) return c.json({ error: "invalid_code" }, 400);
    const offerId = deps.pairOffers?.offerId(code.data);
    if (!offerId) return c.json({ error: "device_offer_unavailable" }, 409);
    // Registers code under this account; Stick pair.start must match. Replaces this account's stale claims.
    if (!(await deps.clients.claimStickCode(account.id, code.data, offerId))) {
      return c.json({ error: "too_many_claims" }, 429);
    }
    const hw = typeof body.hardwareId === "string" ? body.hardwareId.trim() : "";
    if (hw.length >= 4) {
      const { DeviceSetupService } = await import("../services/deviceSetup.js");
      await new DeviceSetupService(deps.db).mark(account.id, hw, ["pair_claimed"]);
    }
    // Nudge the board that advertised this code: show the pair-button caption.
    const notified = deps.pairOffers?.notifyClaimed(
      code.data,
      offerId,
      "Press the pair button to finish pairing",
    ) ?? false;
    console.info(
      JSON.stringify({
        msg: "pair_claim",
        accountId: account.id,
        stickNotified: notified,
      }),
    );
    return c.json({ ok: true, stickNotified: notified });
  });

  /** Flash/setup wizard progress — survives browser changes (Phase B3). */
  app.get("/api/setup/progress", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const { DeviceSetupService } = await import("../services/deviceSetup.js");
    const setup = new DeviceSetupService(deps.db);
    const hardwareId = c.req.query("hardwareId")?.trim();
    if (hardwareId) {
      const row = await setup.get(account.id, hardwareId);
      return c.json({ progress: row });
    }
    const recent = await setup.list(account.id, 20);
    return c.json({ recent });
  });

  app.patch("/api/setup/progress", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<{
      hardwareId?: string;
      steps?: string[];
      clientId?: string | null;
    }>();
    const hardwareId = typeof body.hardwareId === "string" ? body.hardwareId.trim() : "";
    const steps = Array.isArray(body.steps) ? body.steps.map(String) : [];
    if (hardwareId.length < 4 || !steps.length) {
      return c.json({ error: "bad_request" }, 400);
    }
    try {
      const { DeviceSetupService } = await import("../services/deviceSetup.js");
      const progress = await new DeviceSetupService(deps.db).mark(account.id, hardwareId, steps, {
        clientId: body.clientId ?? undefined,
      });
      return c.json({ progress });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "error";
      return c.json({ error: msg }, 400);
    }
  });

  app.post("/api/clients/:id/revoke", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    await deps.clients.revoke(account.id, clientId);
    for (const s of deps.hub.connectionsForAccount(account.id)) {
      if (s.clientId === clientId) {
        deps.hub.send(s, {
          v: PROTOCOL_VERSION,
          type: "client.revoke",
          reason: "revoked_by_user",
        });
        s.ws.close();
        deps.hub.remove(s);
      }
    }
    // Drop from Devices list — soft-revoke alone left a dead row that blocked re-pair.
    await deps.clients.remove(account.id, clientId);
    return c.json({ ok: true });
  });

  /** Stick speaker loudness 0–100 — applies to the next TTS frame on live sessions. */
  app.patch("/api/clients/:id/volume", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    const row = await deps.clients.get(account.id, clientId);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.kind !== "stick") return c.json({ error: "not_a_stick" }, 400);
    let body: { speakerVolume?: unknown };
    try {
      body = (await c.req.json()) as { speakerVolume?: unknown };
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const raw = body.speakerVolume;
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return c.json({ error: "invalid_volume" }, 400);
    }
    const speakerVolume = Math.max(0, Math.min(100, Math.round(raw)));
    const ok = await deps.clients.setSpeakerVolume(account.id, clientId, speakerVolume);
    if (!ok) return c.json({ error: "not_found" }, 404);
    const live = deps.hub.connectionsForAccount(account.id).find((s) => s.clientId === clientId);
    if (live) live.speakerVolume = speakerVolume;
    else {
      const { DeviceIntentsService } = await import("../services/deviceIntents.js");
      const queued = await new DeviceIntentsService(deps.db).enqueue(account.id, clientId, "volume", { speakerVolume }, row.privacyEpoch);
      return c.json({ ok: true, speakerVolume, queued: Boolean(queued) });
    }
    return c.json({ ok: true, speakerVolume });
  });

  /** Devices list label — DB always; queue a settings intent when Stick is offline. */
  app.patch("/api/clients/:id/name", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    const row = await deps.clients.get(account.id, clientId);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.kind !== "stick") return c.json({ error: "not_a_stick" }, 400);
    let body: { name?: unknown };
    try {
      body = (await c.req.json()) as { name?: unknown };
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 40) return c.json({ error: "invalid_name" }, 400);
    await deps.clients.rename(account.id, clientId, name);
    const live = deps.hub.sessionsForAccount(account.id).find((s) => s.clientId === clientId);
    if (!live) {
      const { DeviceIntentsService } = await import("../services/deviceIntents.js");
      const queued = await new DeviceIntentsService(deps.db).enqueue(account.id, clientId, "rename", { name }, row.privacyEpoch);
      return c.json({ ok: true, name, queued: Boolean(queued) });
    }
    return c.json({ ok: true, name });
  });

  app.post("/api/clients/:id/push-ota", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    const row = await deps.clients.get(account.id, clientId);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (await profileSettings(deps.db, account.id, clientId)) return c.json({ error: "independent_device" }, 403);
    if (row.kind !== "stick") return c.json({ error: "not_a_stick" }, 400);

    let body: { version?: string } = {};
    try {
      body = (await c.req.json()) as { version?: string };
    } catch {
      /* empty body = push latest newer */
    }
    const want = typeof body.version === "string" ? body.version.trim() : "";
    const current = row.firmwareVersion || "0.0.0";
    const deviceModel = normalizeDeviceModel(row.deviceModel);

    // Explicit version → upgrade or downgrade. Else only offer active stable if newer.
    // Both scoped to this Stick's hardware model.
    const offer = want
      ? await deps.firmware.offerVersion(deviceModel, want)
      : await deps.firmware.check(deviceModel, current);

    if (!offer.available) {
      await deps.clients.setPendingOta(account.id, clientId, false);
      const active = want ? null : await deps.firmware.getActiveStable(deviceModel);
      const alreadyCurrent = Boolean(active && active.version === current);
      return c.json(
        {
          ok: false,
          error: want ? "unknown_version" : alreadyCurrent ? "already_current" : "no_update",
          currentVersion: row.firmwareVersion ?? null,
          deviceModel,
          offer,
        },
        409,
      );
    }
    if (offer.version === current) {
      await deps.clients.setPendingOta(account.id, clientId, false);
      return c.json(
        {
          ok: false,
          error: "already_current",
          currentVersion: row.firmwareVersion ?? null,
          offer,
        },
        409,
      );
    }

    const { stickCanFetchOtaUrl } = await import("../services/firmware.js");
    if (!stickCanFetchOtaUrl(current, offer.url)) {
      await deps.clients.setPendingOta(account.id, clientId, false);
      return c.json(
        {
          ok: false,
          error: "needs_usb_flash",
          currentVersion: row.firmwareVersion ?? null,
          offer,
          minFirmwareVersion: "0.3.96",
        },
        409,
      );
    }

    if (!(await deps.clients.setPendingOta(account.id, clientId, true, offer.version))) {
      return c.json({ error: "not_found" }, 404);
    }

    const { OTA_MIN_BATTERY_PCT, stickBatteryAllowsOta } = await import("../services/otaBattery.js");
    if (!stickBatteryAllowsOta(row.lastBatteryPct)) {
      return c.json(
        {
          ok: false,
          error: "battery_low",
          minBatteryPct: OTA_MIN_BATTERY_PCT,
          batteryPct: row.lastBatteryPct,
          offer,
          delivered: false,
          /** Queued until Stick reports ≥ minBatteryPct, then welcome/check redelivers. */
          queued: true,
        },
        409,
      );
    }

    let delivered = false;
    const live = deps.hub.sessionsForAccount(account.id).find((s) => s.clientId === clientId);
    if (live && live.kind === "stick" && offer.available) {
      const buddy = await getBuddyForAccount(deps.db, account.id);
      if (buddy) {
        const persona = buddyToPersona(buddy);
        delivered = await deliverStickFirmwareOffer({
          hub: deps.hub,
          voice: deps.voice,
          live,
          persona,
          offer,
          currentVersion: current,
          batteryPct: row.lastBatteryPct,
          onSpoken: async (text) => {
            console.log(
              JSON.stringify({
                msg: "ota_updating_spoken",
                clientId,
                version: offer.version,
              }),
            );
            if (deps.memory) {
              await deps.memory.appendTurn(account.id, buddy.id, "assistant", text);
            }
          },
        });
      } else if (stickBatteryAllowsOta(live.batteryPct ?? row.lastBatteryPct)) {
        const { stickCanFetchOtaUrl } = await import("../services/firmware.js");
        if (stickCanFetchOtaUrl(current, offer.url)) {
          deps.hub.send(live, { v: PROTOCOL_VERSION, type: "firmware.offer", ...offer });
          delivered = true;
        }
      }
    }
    return c.json({
      ok: true,
      offer,
      delivered,
      /** Stick offline: pending_ota set — offer resent on next firmware.check / welcome. */
      queued: !delivered,
    });
  });

  /**
   * Ops / CI: queue (and deliver when online) a firmware version to every active Stick.
   * Auth: admin session or `x-yapbuddy-admin-secret`.
   */
  app.post("/api/admin/ota/push", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    let body: { version?: string; deviceModel?: string } = {};
    try {
      body = (await c.req.json()) as { version?: string; deviceModel?: string };
    } catch {
      /* empty → active stable per Stick model */
    }
    const want = typeof body.version === "string" ? body.version.trim() : "";
    const onlyModel =
      typeof body.deviceModel === "string" && body.deviceModel.trim()
        ? deviceModelSchema.safeParse(body.deviceModel.trim().toLowerCase())
        : null;
    if (onlyModel && !onlyModel.success) return c.json({ error: "bad_device_model" }, 400);
    const { clients: clientsTable } = await import("../db/schema.js");
    const { and, eq } = await import("drizzle-orm");
    const allSticks = await deps.db
      .select()
      .from(clientsTable)
      .where(and(eq(clientsTable.kind, "stick"), eq(clientsTable.status, "active")));
    const sticks = onlyModel
      ? allSticks.filter((r) => normalizeDeviceModel(r.deviceModel) === onlyModel.data)
      : allSticks;
    const { OTA_MIN_BATTERY_PCT, stickBatteryAllowsOta } = await import("../services/otaBattery.js");
    const results: Array<{
      clientId: string;
      deviceModel: string;
      ok: boolean;
      error?: string;
      delivered?: boolean;
      queued?: boolean;
      version?: string;
    }> = [];
    for (const row of sticks) {
      const current = row.firmwareVersion || "0.0.0";
      const deviceModel = normalizeDeviceModel(row.deviceModel);
      const offer = want
        ? await deps.firmware.offerVersion(deviceModel, want)
        : await deps.firmware.check(deviceModel, current);
      if (!offer.available) {
        const active = want ? null : await deps.firmware.getActiveStable(deviceModel);
        results.push({
          clientId: row.id,
          deviceModel,
          ok: false,
          error: want ? "unknown_version" : active?.version === current ? "already_current" : "no_update",
        });
        continue;
      }
      if (offer.version === current) {
        await deps.clients.setPendingOta(row.accountId, row.id, false);
        results.push({
          clientId: row.id,
          deviceModel,
          ok: false,
          error: "already_current",
          version: offer.version,
        });
        continue;
      }
      await deps.clients.setPendingOta(row.accountId, row.id, true, offer.version);
      if (!stickBatteryAllowsOta(row.lastBatteryPct)) {
        results.push({
          clientId: row.id,
          deviceModel,
          ok: true,
          error: "battery_low",
          queued: true,
          version: offer.version,
        });
        continue;
      }
      let delivered = false;
      const live = deps.hub.sessionsForAccount(row.accountId).find((s) => s.clientId === row.id);
      if (live && live.kind === "stick") {
        const buddy = await getBuddyForAccount(deps.db, row.accountId);
        if (buddy) {
          delivered = await deliverStickFirmwareOffer({
            hub: deps.hub,
            voice: deps.voice,
            live,
            persona: buddyToPersona(buddy),
            offer,
            currentVersion: row.firmwareVersion,
            batteryPct: row.lastBatteryPct,
          });
        } else if (stickBatteryAllowsOta(live.batteryPct ?? row.lastBatteryPct)) {
          const { stickCanFetchOtaUrl } = await import("../services/firmware.js");
          if (stickCanFetchOtaUrl(row.firmwareVersion || "", offer.url)) {
            deps.hub.send(live, { v: PROTOCOL_VERSION, type: "firmware.offer", ...offer });
            delivered = true;
          }
        }
      }
      results.push({
        clientId: row.id,
        deviceModel,
        ok: true,
        delivered,
        queued: !delivered,
        version: offer.version,
      });
    }
    return c.json({
      ok: true,
      minBatteryPct: OTA_MIN_BATTERY_PCT,
      results,
    });
  });

  /**
   * Web → Stick push: find-my-Stick / joke / hi, or custom text (daily weather/news later).
   * Hosted nudges use one turn when sent to the Stick.
   */
  const nudgeLastIndex = new Map<string, number>();
  const jokeRecent = new Map<string, string[]>();
  app.post("/api/clients/:id/nudge", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    if (!deps.voice) return c.json({ error: "voice_unavailable" }, 503);
    const { account } = await deps.accounts.ensureAccount(email);
    const clientId = c.req.param("id");
    const row = await deps.clients.get(account.id, clientId);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (await profileSettings(deps.db, account.id, clientId)) return c.json({ error: "independent_device" }, 403);
    if (row.kind !== "stick") return c.json({ error: "not_a_stick" }, 400);

    if (deps.owner || deps.billing.meteringEnabled()) {
      const gate = await deps.billing.assertCanTalk(account.id, clientId);
      if (!gate.allowed) return c.json({ error: gate.blockReason }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      kind?: string;
      text?: string;
    } | null;
    const kind = body?.kind ?? "hi";
    const allowed: StickNudgeKind[] = ["find", "joke", "hi"];
    let text: string;
    let jokeSource: string | undefined;
    if (kind === "custom") {
      text = body?.text?.trim() ?? "";
      if (!text || text.length > 280) return c.json({ error: "text_required" }, 400);
    } else if (kind === "joke") {
      const buddy = await getBuddyForAccount(deps.db, account.id);
      if (!buddy) return c.json({ error: "buddy_missing" }, 404);
      const persona = buddyToPersona(buddy);
      const recentKey = `${clientId}:joke`;
      const { recentBuddyJokes, rememberBuddyJoke } = await import("../jobs/stickNudge.js");
      const recent = [
        ...(jokeRecent.get(recentKey) ?? []),
        ...recentBuddyJokes(persona.buddyId),
      ];
      const composed = composeJokeNudge({
        persona,
        avoidTexts: recent,
      });
      text = composed.text;
      jokeSource = composed.source;
      nudgeLastIndex.set(recentKey, composed.index);
      // Keep a full pool cycle of recent jokes so Devices nudge doesn't repeat early.
      jokeRecent.set(recentKey, [...recent, text].slice(-16));
      rememberBuddyJoke(persona.buddyId, text);
    } else if ((allowed as string[]).includes(kind)) {
      const buddy = await getBuddyForAccount(deps.db, account.id);
      if (!buddy) return c.json({ error: "buddy_missing" }, 404);
      const mapKey = `${clientId}:${kind}`;
      const picked = stickNudgeLine(
        kind as StickNudgeKind,
        buddyToPersona(buddy).speakingLanguage,
        nudgeLastIndex.get(mapKey),
      );
      nudgeLastIndex.set(mapKey, picked.index);
      text = picked.text;
    } else {
      return c.json({ error: "bad_kind" }, 400);
    }

    const live = deps.hub.sessionsForAccount(account.id).find((s) => s.clientId === clientId);
    if (!live || live.kind !== "stick") {
      const { DeviceIntentsService } = await import("../services/deviceIntents.js");
      const queued = await new DeviceIntentsService(deps.db).enqueue(account.id, clientId, "nudge", {
        text,
        nudgeKind: kind,
        ...(jokeSource ? { jokeSource } : {}),
      }, row.privacyEpoch);
      if (!queued) return c.json({ error: "device_changed" }, 409);
      return c.json({ ok: true, kind, text, queued: true, ...(jokeSource ? { jokeSource } : {}) });
    }
    if (live.privacyEpoch !== row.privacyEpoch || (live.ensureCurrent && !await live.ensureCurrent())) {
      return c.json({ error: "device_changed" }, 409);
    }
    if (live.turnInProgress) return c.json({ error: "busy" }, 409);

    const buddy = await getBuddyForAccount(deps.db, account.id);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const persona = buddyToPersona(buddy);
    const hold = await deps.billing.reserveTurn(account.id, [live]);
    if (!hold.usage.allowed) return c.json({ error: hold.usage.blockReason }, 403);
    try {
      const sent = await pushSpeakToStick({ hub: deps.hub, voice: deps.voice, live, persona, text });
      if (!sent.durationMs) return c.json({ error: "device_changed" }, 409);
      await hold.finish();
    } finally {
      await hold.release();
    }
    console.log(
      JSON.stringify({
        msg: "stick_nudge",
        clientId,
        kind,
        textLen: text.length,
        ...(jokeSource ? { jokeSource } : {}),
      }),
    );
    return c.json({ ok: true, kind, text, ...(jokeSource ? { jokeSource } : {}) });
  });

  app.get("/api/persona", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const buddy = await getBuddyForAccount(deps.db, account.id);
    return c.json({ persona: buddy ? buddyToPersona(buddy, account) : null });
  });

  /** Account Ledger panel — short-term personal log (≤30 days, then wiped). */
  app.get("/api/account/ledger", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const ledger = await getLedger();
    const { LEDGER_RETENTION_DAYS } = await import("../services/ledger.js");
    const book = (c.req.query("book") ?? "").trim() || undefined;
    const [entries, books, totalsToday] = await Promise.all([
      ledger.list(account.id, { book, limit: 50 }),
      ledger.listBooks(account.id),
      ledger.totals(account.id, "today", { book }),
    ]);
    return c.json({
      retentionDays: LEDGER_RETENTION_DAYS,
      books,
      book: book ?? null,
      totalsToday,
      entries: entries.map((e) => ({
        id: e.id,
        book: e.book,
        kind: e.kind,
        label: e.label,
        amount: e.amount,
        unit: e.unit,
        note: e.note,
        at: e.at.toISOString(),
      })),
    });
  });

  app.post("/api/account/ledger", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<Record<string, unknown>>();
    const book = String(body.book ?? "").trim();
    const kind = String(body.kind ?? "").trim();
    if (!kind) return c.json({ error: "kind_required" }, 400);
    const ledger = await getLedger();
    const unit = typeof body.unit === "string" ? body.unit : "";
    const label = typeof body.label === "string" ? body.label : "";
    const note = typeof body.note === "string" ? body.note : "";
    try {
      const resolved = await ledger.resolveBook(account.id, { book, kind, unit, label, note });
      const row = await ledger.add(account.id, {
        book: resolved.book,
        kind,
        amount: body.amount as number | null | undefined,
        unit,
        label,
        note,
      });
      return c.json({
        ok: true,
        inferredBook: resolved.inferred,
        entry: {
          id: row.id,
          book: row.book,
          kind: row.kind,
          label: row.label,
          amount: row.amount,
          unit: row.unit,
          note: row.note,
          at: row.at.toISOString(),
        },
      });
    } catch (err) {
      if (String(err).includes("ledger_too_old")) return c.json({ error: "ledger_too_old" }, 400);
      throw err;
    }
  });

  app.delete("/api/account/ledger/:id", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const entryId = c.req.param("id");
    const ledger = await getLedger();
    const ok = await ledger.removeById(account.id, entryId);
    if (!ok) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/api/account/ledger", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const ledger = await getLedger();
    const book = (c.req.query("book") ?? "").trim() || undefined;
    const deleted = await ledger.clear(account.id, book);
    return c.json({ ok: true, deleted, book: book ?? null });
  });

  /** Account Memory panel — list / edit / forget structured facts. */
  app.get("/api/account/memory", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const buddy = await getBuddyForAccount(deps.db, account.id);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const memory = deps.memory ?? new (await import("../services/memory.js")).MemoryService(deps.db);
    const data = await memory.getEditableMemory(buddy.id);
    return c.json(data);
  });

  app.patch("/api/account/memory", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const buddy = await getBuddyForAccount(deps.db, account.id);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const body = await c.req.json<Record<string, unknown>>();
    const { FACT_KEYS } = await import("../services/memoryFacts.js");
    const patch: Partial<Record<(typeof FACT_KEYS)[number], string | null>> = {};
    for (const key of FACT_KEYS) {
      if (!(key in body)) continue;
      const v = body[key];
      if (v === null || v === "") patch[key] = null;
      else if (typeof v === "string") patch[key] = v;
      else return c.json({ error: "invalid_fact", key }, 400);
    }
    if (!Object.keys(patch).length) return c.json({ error: "empty_patch" }, 400);
    const memory = deps.memory ?? new (await import("../services/memory.js")).MemoryService(deps.db);
    const data = await memory.patchEditableMemory(buddy.id, patch);
    const updated = await getBuddyForAccount(deps.db, account.id);
    if (updated && "lives" in patch) {
      deps.hub.fanoutAccount(account.id, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona: buddyToPersona(updated, account),
      });
    }
    return c.json(data);
  });

  app.delete("/api/account/memory", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const buddy = await getBuddyForAccount(deps.db, account.id);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const memory = deps.memory ?? new (await import("../services/memory.js")).MemoryService(deps.db);
    await memory.clearMemory(buddy.id);
    const updated = await getBuddyForAccount(deps.db, account.id);
    if (updated) {
      deps.hub.fanoutAccount(account.id, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona: buddyToPersona(updated, account),
      });
    }
    return c.json({ ok: true, facts: {}, residue: "" });
  });

  /** End-clients may only tweak preferences — never character identity. */
  app.patch("/api/persona", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<Record<string, unknown>>();
    const locked = ["animal", "gender", "voiceProviderVoiceId", "speakingLanguage", "displayName"];
    if (locked.some((k) => k in body)) {
      return c.json(
        {
          error: "character_locked",
          message: "Character is assigned by the backend; clients cannot change it.",
        },
        403,
      );
    }
    const parsed = personaPatchSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "invalid_persona", issues: parsed.error.issues }, 400);
    }
    const persona = await updateClientPersona(deps.db, buddy.id, {
      tone: parsed.data.tone,
      softMode: parsed.data.softMode,
      proactivePerDay: parsed.data.proactivePerDay,
      webSearchEnabled:
        typeof body.webSearchEnabled === "boolean" ? body.webSearchEnabled : undefined,
      brainMode:
        body.brainMode === "buddy" || body.brainMode === "agent"
          ? body.brainMode
          : undefined,
      quietHours: parsed.data.quietHours,
      homeCity: parsed.data.homeCity,
      uiTheme: parsed.data.uiTheme,
      uiBg: parsed.data.uiBg,
    });
    deps.hub.fanoutAccount(account.id, {
      v: PROTOCOL_VERSION,
      type: "persona.updated",
      persona,
    });
    const layoutTouched = parsed.data.uiTheme != null || parsed.data.uiBg != null;
    if (layoutTouched) {
      const stickOnline = deps.hub
        .sessionsForAccount(account.id)
        .some((s) => s.kind === "stick");
      if (!stickOnline) {
        const profiles = await ownerProfiles(deps.db, account.id);
        const sticks = (await deps.clients.list(account.id)).filter((c) => c.kind === "stick" && !profiles.has(c.id));
        if (sticks.length) {
          const { DeviceIntentsService } = await import("../services/deviceIntents.js");
          const q = new DeviceIntentsService(deps.db);
          for (const s of sticks) {
            await q.enqueue(account.id, s.id, "layout", {
              uiTheme: persona.uiTheme,
              uiBg: persona.uiBg,
            }, s.privacyEpoch);
          }
        }
      }
    }
    return c.json({ persona });
  });

  app.get("/api/characters", (c) =>
    c.json({
      defaultCharacterId: resolveCatalogId(deps.env.DEFAULT_CHARACTER_ID),
      characters: Object.values(CHARACTER_CATALOG)
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((ch) => ({
          id: ch.id,
          displayName: ch.displayName,
          animal: ch.animal,
          gender: ch.gender,
          speakingLanguage: ch.speakingLanguage,
        })),
    }),
  );

  /** Speak a “swapped in” gag on live Sticks as the NEW persona (new voice/lang). */
  async function announceCharacterSwitch(accountId: string, persona: import("@yapbuddy/protocol").Persona) {
    if (!deps.voice) return;
    if ((deps.owner || deps.billing.meteringEnabled()) && !(await deps.billing.assertCanTalk(accountId)).allowed) return;
    const text = characterSwitchLine(persona);
    const sticks = deps.hub
      .sessionsForAccount(accountId)
      .filter((s) => s.kind === "stick");
    for (const live of sticks) {
      try {
        await pushSpeakToStick({ hub: deps.hub, voice: deps.voice, live, persona, text });
      } catch (err) {
        console.warn(
          JSON.stringify({
            msg: "character_switch_announce_failed",
            clientId: live.clientId,
            error: String(err),
          }),
        );
      }
    }
  }

  /** Signed-in user: pick catalog character for their own account. */
  app.post("/api/character", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const body = await c.req.json<{ characterId?: string }>();
    if (!body.characterId) return c.json({ error: "characterId_required" }, 400);
    try {
      const { account } = await deps.accounts.ensureAccount(email);
      const prev = await getBuddyForAccount(deps.db, account.id);
      const prevId = prev ? resolveCharacterId(prev) : null;
      const persona = await assignCharacterById(deps.db, account.id, body.characterId);
      deps.hub.fanoutAccount(account.id, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona,
      });
      if (prevId !== body.characterId) {
        void announceCharacterSwitch(account.id, persona);
      }
      return c.json({ ok: true, characterId: body.characterId, persona });
    } catch (err) {
      return c.json({ error: String(err) }, 400);
    }
  });

  /** Ops-only: assign catalog character to an account email. */
  app.post("/api/admin/character", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json<{ email?: string; characterId?: string }>();
    if (!body.email || !body.characterId) {
      return c.json({ error: "email_and_characterId_required" }, 400);
    }
    try {
      const { account } = await deps.accounts.ensureAccount(body.email);
      const prev = await getBuddyForAccount(deps.db, account.id);
      const prevId = prev ? resolveCharacterId(prev) : null;
      const persona = await assignCharacterById(deps.db, account.id, body.characterId);
      deps.hub.fanoutAccount(account.id, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona,
      });
      if (prevId !== body.characterId) {
        void announceCharacterSwitch(account.id, persona);
      }
      return c.json({
        ok: true,
        characterId: body.characterId,
        persona,
      });
    } catch (err) {
      return c.json({ error: String(err) }, 400);
    }
  });

  /** Ops: delete leftover gateway / vitest e2e accounts (local desk only — also on Core boot). */
  app.post("/api/admin/accounts/purge-e2e", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    // Staging/prod must never wipe via this button — harness leftovers are desk-only.
    if (deps.env.ALLOW_DEV_LOGIN !== "1") {
      return c.json({ error: "purge_e2e_local_only" }, 403);
    }
    const { deleted } = await purgeE2eAccounts(deps.db, deps.accounts);
    return c.json({ ok: true, deleted: deleted.length, emails: deleted });
  });

  /** Last ~10 voice turns (in-memory) — STT/LLM/TTS breakdown for bottleneck hunting. */
  app.get("/api/admin/turns", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const { listTurns } = await import("../debug/turnRing.js");
    return c.json({ turns: listTurns() });
  });

  /** All Stick clients (for battery / OTA ops). */
  app.get("/api/admin/sticks", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    // Harness accounts are hidden from ops views; gateway e2e opts back in to see its fakes.
    const includeTest = c.req.query("includeTest") === "1";
    const { clients: clientsTable } = await import("../db/schema.js");
    const { desc, eq } = await import("drizzle-orm");
    const rows = await deps.db
      .select({
        id: clientsTable.id,
        accountId: clientsTable.accountId,
        name: clientsTable.name,
        status: clientsTable.status,
        hardwareId: clientsTable.hardwareId,
        firmwareVersion: clientsTable.firmwareVersion,
        deviceModel: clientsTable.deviceModel,
        lastBatteryPct: clientsTable.lastBatteryPct,
        lastRssi: clientsTable.lastRssi,
        lastSeenAt: clientsTable.lastSeenAt,
        pendingOta: clientsTable.pendingOta,
      })
      .from(clientsTable)
      .where(eq(clientsTable.kind, "stick"))
      .orderBy(desc(clientsTable.lastSeenAt));
    const online = new Set(
      [...new Set(rows.map((r) => r.accountId))].flatMap((aid) => deps.hub.onlineClients(aid)),
    );
    const emailByAccount = new Map(
      (await deps.db.select({ id: accounts.id, email: accounts.email }).from(accounts)).map((a) => [
        a.id,
        a.email,
      ]),
    );
    return c.json({
      sticks: rows
        .map((r) => ({
          ...r,
          deviceModel: normalizeDeviceModel(r.deviceModel),
          email: emailByAccount.get(r.accountId) ?? null,
          online: online.has(r.id),
        }))
        .filter((r) => includeTest || !isE2eAccountEmail(r.email)),
    });
  });

  /**
   * Ops cue cards: speak scripted line(s) on any Stick (same TTS path as Devices nudge).
   * One line = Speak next; several = Play all with playback gaps.
   */
  app.post("/api/admin/script/play", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    if (!deps.voice) return c.json({ error: "voice_unavailable" }, 503);

    const body = (await c.req.json().catch(() => null)) as {
      clientId?: string;
      lines?: unknown;
    } | null;
    const clientId = body?.clientId?.trim() ?? "";
    const raw = Array.isArray(body?.lines) ? body.lines : [];
    const lines = raw
      .map((l) => (typeof l === "string" ? l.trim() : ""))
      .filter(Boolean)
      .slice(0, 20);
    if (!clientId) return c.json({ error: "clientId_required" }, 400);
    if (!lines.length) return c.json({ error: "lines_required" }, 400);
    if (lines.some((l) => l.length > 280)) return c.json({ error: "line_too_long" }, 400);

    const { clients: clientsTable } = await import("../db/schema.js");
    const rows = await deps.db
      .select({
        id: clientsTable.id,
        accountId: clientsTable.accountId,
        kind: clientsTable.kind,
        privacyEpoch: clientsTable.privacyEpoch,
      })
      .from(clientsTable)
      .where(eq(clientsTable.id, clientId))
      .limit(1);
    const row = rows[0];
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.kind !== "stick") return c.json({ error: "not_a_stick" }, 400);

    if (await profileSettings(deps.db, row.accountId, clientId)) return c.json({ error: "independent_device" }, 403);
    const live = deps.hub
      .sessionsForAccount(row.accountId)
      .find((s) => s.clientId === clientId && s.kind === "stick");
    if (!live) {
      const { DeviceIntentsService } = await import("../services/deviceIntents.js");
      const queued = await new DeviceIntentsService(deps.db).enqueue(row.accountId, clientId, "speak", { lines }, row.privacyEpoch);
      if (!queued) return c.json({ error: "device_changed" }, 409);
      return c.json({ ok: true, spoken: lines, queued: true });
    }
    if (live.privacyEpoch !== row.privacyEpoch || (live.ensureCurrent && !await live.ensureCurrent())) {
      return c.json({ error: "device_changed" }, 409);
    }
    if (live.turnInProgress) return c.json({ error: "busy" }, 409);

    const buddy = await getBuddyForAccount(deps.db, row.accountId);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const persona = buddyToPersona(buddy);

    const spoken: string[] = [];
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i]!;
      if (live.turnInProgress) return c.json({ error: "busy", spoken }, 409);
      const { durationMs } = await pushSpeakToStick({
        hub: deps.hub,
        voice: deps.voice,
        live,
        persona,
        text,
      });
      if (!durationMs) return c.json({ error: "device_changed", spoken }, 409);
      spoken.push(text);
      live.busyUntil = Date.now() + durationMs + 1000;
      if (i < lines.length - 1) {
        await sleep(Math.min(Math.max(durationMs, 800) + 400, 14_000));
      }
    }

    console.log(
      JSON.stringify({
        msg: "admin_script_play",
        clientId,
        lines: spoken.length,
      }),
    );
    return c.json({ ok: true, spoken });
  });

  /** Stick battery drain: GET /api/admin/battery?clientId=…&hours=24 */
  app.get("/api/admin/battery", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const clientId = c.req.query("clientId");
    if (!clientId) return c.json({ error: "clientId required" }, 400);
    const hours = Math.min(Math.max(Number(c.req.query("hours")) || 24, 1), 24 * 14);
    const { batteryReport } = await import("../services/battery.js");
    return c.json(await batteryReport(deps.db, clientId, hours));
  });

  app.get("/api/admin/waitlist", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const rows = await listWaitlist(deps.db);
    return c.json({
      signups: rows.map((r) => ({
        id: r.id,
        email: r.email,
        interests: interestsFromDb(r.interests),
        source: r.source,
        sourceOther: r.sourceOther,
        locale: r.locale,
        consentedAt: r.consentedAt,
        unsubscribedAt: r.unsubscribedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    });
  });

  app.get("/api/admin/accounts", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const rows = await deps.db.select().from(accounts);
    const out = [];
    for (const a of rows) {
      if (isE2eAccountEmail(a.email)) continue;
      const buddy = await getBuddyForAccount(deps.db, a.id);
      const usage = await deps.billing.evaluate(a);
      out.push({
        email: a.email,
        accountId: a.id,
        role: a.role,
        plan: a.plan,
        entitlementActive: a.entitlementActive,
        stripeCustomerId: a.stripeCustomerId,
        characterId: buddy ? resolveCharacterId(buddy) : null,
        persona: buddy ? buddyToPersona(buddy) : null,
        usage,
      });
    }
    return c.json({
      accounts: out,
      hostedCapabilities: resolveHostedCapabilities(deps.env),
    });
  });

  app.post("/api/admin/accounts/delete", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json<{ email?: string }>();
    if (!body.email) return c.json({ error: "email_required" }, 400);
    if (resolveHostedCapabilities(deps.env)) {
      const [target] = await deps.db.select().from(accounts).where(eq(accounts.email, body.email.trim().toLowerCase()));
      if (!target) return c.json({ error: "not_found" }, 404);
      if (target.stripeCustomerId || target.entitlementActive) return c.json({ error: "billing_account_protected" }, 409);
    }
    // The single owner uses the account deletion flow with explicit email
    // confirmation, settings cleanup and setup-token invalidation.
    if (deps.owner) return c.json({ error: "use_account_delete" }, 403);
    const accountId = await deps.accounts.deleteByEmail(body.email);
    if (!accountId) return c.json({ error: "not_found" }, 404);
    for (const s of deps.hub.sessionsForAccount(accountId)) {
      deps.hub.send(s, {
        v: PROTOCOL_VERSION,
        type: "client.revoke",
        reason: "account_deleted",
      });
      s.ws.close();
      deps.hub.remove(s);
    }
    return c.json({ ok: true, accountId });
  });

  /**
   * Ops: wipe chat turns, full memory, or reset onboarding (home city +
   * onboarding_status → needed) so the next Stick welcome re-runs the quiz.
   */
  app.post("/api/admin/accounts/wipe", async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json<{ email?: string; scope?: "chat" | "memory" | "onboarding" }>();
    if (!body.email) return c.json({ error: "email_required" }, 400);
    const scope =
      body.scope === "onboarding" ? "onboarding" : body.scope === "chat" ? "chat" : "memory";
    const rows = await deps.db.select().from(accounts).where(eq(accounts.email, body.email)).limit(1);
    const account = rows[0];
    if (!account) return c.json({ error: "not_found" }, 404);

    if (scope === "chat") {
      const memory = deps.memory ?? new (await import("../services/memory.js")).MemoryService(deps.db);
      await memory.clearChatHistoryForAccount(account.id);
    } else {
      await deps.db.delete(memoryTurns).where(eq(memoryTurns.accountId, account.id));
      await deps.db
        .update(buddies)
        .set(
          scope === "onboarding"
            ? {
                memoryBrief: "",
                memoryBriefDay: "",
                homeCity: "",
                onboardingStatus: "needed",
              }
            : { memoryBrief: "", memoryBriefDay: "" },
        )
        .where(eq(buddies.accountId, account.id));
    }

    const buddy = await getBuddyForAccount(deps.db, account.id);
    const persona = buddy ? buddyToPersona(buddy) : null;
    if (persona) {
      deps.hub.fanoutAccount(account.id, {
        v: PROTOCOL_VERSION,
        type: "persona.updated",
        persona,
      });
    }
    return c.json({ ok: true, accountId: account.id, scope, persona });
  });

  app.patch("/api/billing/language", async c => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    if (!deps.billing.meteringEnabled()) return c.json({ error: "hosted_only" }, 403);
    const body = await c.req.json<{ locale?: unknown }>().catch(() => null);
    const parsed = uiLocaleSchema.nullable().safeParse(body?.locale);
    if (!parsed.success) return c.json({ error: "invalid_locale" }, 400);
    const { account } = await deps.accounts.ensureAccount(email);
    if (account.closedAt || account.deleteAfter) return c.json({ error: "account_closed" }, 403);
    await deps.db.update(accounts).set({ billingLocale: parsed.data }).where(eq(accounts.id, account.id));
    return c.json({ billingLocale: parsed.data });
  });

  app.get("/api/billing/usage", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const usage = {
      ...await deps.billing.evaluate(account),
      billingLocale: account.billingLocale,
      paymentDeadline: account.paymentFailedAt
        ? new Date(+account.paymentFailedAt + 14 * 86400000).toISOString() : undefined,
      retainUntil: account.retainUntil?.toISOString(),
      availablePlans: deps.env.WAITLIST_MODE === "0" ? plans(deps.env).map(({ key, amounts }) => ({ key, amounts })) : [],
      hasCustomer: Boolean(account.stripeCustomerId),
    };
    const hostedCapabilities = resolveHostedCapabilities(deps.env);
    return c.json({
      deployMode: deps.env.DEPLOY_MODE,
      hostedCapabilities,
      role: account.role,
      ageAttested: Boolean(account.ageAttestedAt) && account.ageAttestationVersion === AGE_ATTESTATION_VERSION,
      legalAccepted: Boolean(account.legalAcceptedAt),
      cloudAiConsented: Boolean(account.cloudAiConsentedAt),
      // Dates shown back to the user on Account → Access (their own consent record).
      ageAttestationVersion: account.ageAttestationVersion,
      ageAttestedAt: account.ageAttestedAt?.toISOString() ?? null,
      legalAcceptedAt: account.legalAcceptedAt?.toISOString() ?? null,
      cloudAiConsentedAt: account.cloudAiConsentedAt?.toISOString() ?? null,
      telemetry: {
        mode: deps.env.TELEMETRY_MODE,
        consented: Boolean(account.telemetryConsentedAt),
        consentedAt: account.telemetryConsentedAt?.toISOString() ?? null,
        /** Hosted users can toggle when deploy allows basic. Self-host: admin env only. */
        userCanToggle:
          deps.env.DEPLOY_MODE === "hosted" && deps.env.TELEMETRY_MODE === "basic",
      },
      usage,
    });
  });

  /** ADR 0011 — attest 17+ (required before hosted talk / Stripe checkout). */
  app.post("/api/account/age-attest", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const body = await c.req.json<{ attested?: boolean }>().catch(() => null);
    if (body?.attested !== true) return c.json({ error: "age_required" }, 400);
    const { account } = await deps.accounts.ensureAccount(email);
    const at = await deps.accounts.attestAge(account.id);
    return c.json({ ok: true, ageAttested: true, ageAttestedAt: at.toISOString() });
  });

  app.post("/api/account/legal-accept", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const body = await c.req.json<{ accepted?: boolean }>().catch(() => null);
    if (body?.accepted !== true) return c.json({ error: "legal_required" }, 400);
    const { account } = await deps.accounts.ensureAccount(email);
    const at = await deps.accounts.acceptLegal(account.id);
    return c.json({ ok: true, legalAccepted: true, legalAcceptedAt: at.toISOString() });
  });

  app.post("/api/account/cloud-ai-consent", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const body = await c.req.json<{ consented?: boolean }>().catch(() => null);
    if (body?.consented !== true) return c.json({ error: "cloud_ai_required" }, 400);
    const { account } = await deps.accounts.ensureAccount(email);
    const at = await deps.accounts.consentCloudAi(account.id);
    return c.json({ ok: true, cloudAiConsented: true, cloudAiConsentedAt: at.toISOString() });
  });

  app.get("/api/account/export", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    const memory = deps.memory ?? new (await import("../services/memory.js")).MemoryService(deps.db);
    const ledger = await getLedger();
    const mem = await memory.getEditableMemory(buddy.id);
    const turns = await memory.listStoredTurns(buddy.id);
    const books = await ledger.list(account.id, { limit: 10_000 });
    const deviceRows = await deps.clients.list(account.id);
    return c.json({
      exportedAt: new Date().toISOString(),
      email: account.email,
      ageAttestationVersion: account.ageAttestationVersion,
      ageAttestedAt: account.ageAttestedAt?.toISOString() ?? null,
      legalAcceptedAt: account.legalAcceptedAt?.toISOString() ?? null,
      cloudAiConsentedAt: account.cloudAiConsentedAt?.toISOString() ?? null,
      telemetryConsentedAt: account.telemetryConsentedAt?.toISOString() ?? null,
      persona: buddyToPersona(buddy, account),
      memory: mem,
      turns,
      devices: deviceRows.map((cl) => ({
        id: cl.id,
        name: cl.name,
        kind: cl.kind,
        status: cl.status,
        hardwareId: cl.hardwareId,
        deviceModel: cl.kind === "stick" ? normalizeDeviceModel(cl.deviceModel) : cl.deviceModel,
        firmwareVersion: cl.firmwareVersion,
        lastSeenAt: cl.lastSeenAt?.toISOString() ?? null,
      })),
      ledger: books,
    });
  });

  app.post("/api/account/delete", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const body = await c.req.json<{ confirmEmail?: string }>().catch(() => null);
    if ((body?.confirmEmail ?? "").trim().toLowerCase() !== email) {
      return c.json({ error: "confirm_email_mismatch" }, 400);
    }
    if (resolveHostedCapabilities(deps.env)) {
      const stripe = createStripe(deps.env);
      if (!stripe) return c.json({ error: "billing_unavailable" }, 503);
      const { account } = await deps.accounts.ensureAccount(email);
      const deletionAt = await requestDeletion(deps.db, stripe, account.id);
      return c.json({ ok: true, deletionAt });
    }
    const owner = deps.owner;
    const accountId = owner ? await deps.db.transaction(async tx => {
      const { sql } = await import("drizzle-orm");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(87231401)`);
      const id = await deps.accounts.deleteByEmail(email, tx);
      if (id) await owner.clear(tx);
      return id;
    }) : await deps.accounts.deleteByEmail(email);
    if (!accountId) return c.json({ error: "not_found" }, 404);
    await owner?.load();
    for (const s of deps.hub.connectionsForAccount(accountId)) {
      deps.hub.send(s, {
        v: PROTOCOL_VERSION,
        type: "client.revoke",
        reason: "account_deleted",
      });
      s.ws.close();
      deps.hub.remove(s);
    }
    return c.json({ ok: true });
  });

  /** Hosted basic telemetry opt-in / withdraw (docs/TELEMETRY.md). */
  app.post("/api/account/telemetry-consent", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    if (deps.env.DEPLOY_MODE !== "hosted") {
      return c.json({ error: "selfhost_admin_telemetry" }, 400);
    }
    if (deps.env.TELEMETRY_MODE !== "basic") {
      return c.json({ error: "telemetry_disabled" }, 403);
    }
    const body = await c.req.json<{ consented?: boolean }>().catch(() => null);
    if (typeof body?.consented !== "boolean") {
      return c.json({ error: "consent_required" }, 400);
    }
    const { account } = await deps.accounts.ensureAccount(email);
    const at = await deps.accounts.setTelemetryConsent(account.id, body.consented);
    return c.json({
      ok: true,
      consented: Boolean(at),
      consentedAt: at?.toISOString() ?? null,
    });
  });

  app.post("/api/billing/checkout", async (c) => {
    if (deps.env.WAITLIST_MODE !== "0") return c.json({ error: "waitlist_only" }, 403);
    const stripe = createStripe(deps.env);
    if (!stripe) return c.json({ error: "hosted_saas_locked" }, 403);
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    if (account.closedAt) return c.json({ error: "account_closed" }, 403);
    if (!account.ageAttestedAt || account.ageAttestationVersion !== AGE_ATTESTATION_VERSION) return c.json({ error: "age_required" }, 403);
    if (!account.legalAcceptedAt) return c.json({ error: "legal_required" }, 403);
    if (!account.cloudAiConsentedAt) return c.json({ error: "cloud_ai_required" }, 403);
    if (account.entitlementActive) return c.json({ error: ALREADY_SUBSCRIBED }, 409);
    try {
      const body = await c.req.json<{ plan?: string; currency?: string }>().catch(() => null);
      const { url } = await createCheckoutSession({
        env: deps.env,
        stripe,
        db: deps.db,
        accountId: account.id,
        plan: body?.plan ?? "standard-month",
        currency: body?.currency ?? "usd",
      });
      return c.json({ url });
    } catch (err) {
      if (err instanceof Error && err.message === ALREADY_SUBSCRIBED) {
        return c.json({ error: ALREADY_SUBSCRIBED }, 409);
      }
      if (err instanceof Error && err.message === "invalid_plan") return c.json({ error: "invalid_plan" }, 400);
      return c.json({ error: "checkout_unavailable" }, 503);
    }
  });

  app.post("/api/billing/portal", async (c) => {
    const stripe = createStripe(deps.env);
    if (!stripe) return c.json({ error: "hosted_saas_locked" }, 403);
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    if (account.closedAt || account.deleteAfter) return c.json({ error: "account_closed" }, 403);
    if (!account.stripeCustomerId) {
      return c.json({ error: "no_stripe_customer" }, 400);
    }
    try {
      const { url } = await createPortalSession({
        env: deps.env,
        stripe,
        customerId: account.stripeCustomerId,
      });
      return c.json({ url });
    } catch {
      return c.json({ error: "portal_unavailable" }, 503);
    }
  });

  app.post("/api/admin/billing/outage", async c => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    if (!deps.billing.meteringEnabled()) return c.json({ error: "hosted_only" }, 403);
    const parsed = outageBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_incident" }, 400);
    const { id, affected, scope, dryRun, verified } = parsed.data;
    if (Boolean(affected) === Boolean(scope)) return c.json({ error: "invalid_incident" }, 400);
    if (!dryRun && (verified === false || (scope && verified !== true))) {
      return c.json({ error: "verification_required" }, 400);
    }
    if (!outageTimestamp.safeParse(parsed.data.start).success || !outageTimestamp.safeParse(parsed.data.end).success) {
      return c.json({ error: "invalid_dates" }, 400);
    }
    const start = new Date(parsed.data.start);
    const end = new Date(parsed.data.end);
    if (!(start < end && +end <= Date.now())) return c.json({ error: "invalid_dates" }, 400);
    const incident: OutageIncident = affected ? { id, start, end, affected } : { id, start, end, scope: "all_paid_accounts" };
    try {
      if (dryRun) return c.json({ accounts: await previewOutage(deps.db, incident) });
      return c.json({ credited: await creditOutage(deps.db, deps.billing, incident) });
    } catch (error) {
      if (error instanceof IncidentConflictError) return c.json({ error: error.message }, 409);
      throw error;
    }
  });

  /** Manual complimentary turns, no customer top-up sales. */
  app.post("/api/admin/billing/topup", async (c) => {
    if (!resolveHostedCapabilities(deps.env)) {
      return c.json({ error: "hosted_saas_locked" }, 403);
    }
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json<{ email?: string; turns?: number }>();
    if (!body.email || !body.turns || body.turns < 1) {
      return c.json({ error: "email_and_turns_required" }, 400);
    }
    const { account } = await deps.accounts.ensureAccount(body.email);
    const usage = await deps.billing.addBonusTurns(account.id, body.turns);
    return c.json({ ok: true, usage });
  });

  /** Ops / Stripe stub: activate subscription entitlement (hosted SaaS only). */
  app.post("/api/admin/billing/activate", async (c) => {
    if (!resolveHostedCapabilities(deps.env)) {
      return c.json({ error: "hosted_saas_locked" }, 403);
    }
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json<{ email?: string; stripeCustomerId?: string }>();
    if (!body.email) return c.json({ error: "email_required" }, 400);
    const { account } = await deps.accounts.ensureAccount(body.email);
    const usage = await deps.billing.activateSubscription(account.id, body.stripeCustomerId);
    return c.json({ ok: true, usage });
  });

  /** Stripe webhook — constructEvent when STRIPE_WEBHOOK_SECRET set. */
  app.post("/api/billing/stripe-webhook", async (c) => {
    const stripe = createStripe(deps.env);
    if (!stripe) return c.json({ error: "hosted_saas_locked" }, 403);
    const payload = await c.req.text();
    const sig = c.req.header("stripe-signature") ?? undefined;
    try {
      const result = await handleStripeWebhook({
        env: deps.env,
        stripe,
        db: deps.db,
        accounts: deps.accounts,
        clients: deps.clients,
        hub: deps.hub,
        rawBody: payload,
        signature: sig,
      });
      return c.json(result);
    } catch (err) {
      const invalid = err instanceof Error && (err.name === "StripeSignatureVerificationError" || err.message === "missing_signature");
      return c.json({ error: invalid ? "invalid_signature" : "billing_retry_required" }, invalid ? 400 : 503);
    }
  });

  app.get("/api/plugins", (c) => c.json({ plugins: deps.plugins.list() }));

  app.get("/api/agents/status", (c) =>
    c.json({
      agents: deps.agents?.status() ?? { hermes: false, openclaw: false, pipedream: false },
    }),
  );

  const bearerOf = (c: { req: { header: (n: string) => string | undefined } }) =>
    c.req.header("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";

  const sameSecret = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };

  /** Which of this account's agent providers the Bearer matches (per-account tokens, never Core env). */
  const accountCallers = (auth: string, brain: AccountBrain): AgentProviderId[] => {
    if (!auth) return [];
    const out: AgentProviderId[] = [];
    // Hermes/OpenClaw plugins share the account pair token (outbound WS + HTTP invoke).
    if (brain.agentPairToken && sameSecret(auth, brain.agentPairToken)) {
      out.push("hermes", "openclaw");
    }
    if (brain.webhookSecret && sameSecret(auth, brain.webhookSecret)) out.push("webhook");
    return out;
  };

  /**
   * Account addressed by an agent request. Only the admin break-glass may create one from an
   * email; token callers must name an existing account (missing and mismatched both → 401).
   */
  async function agentAccount(ids: { accountId?: string; email?: string }, admin: boolean) {
    const accountId = ids.accountId?.trim();
    if (accountId) return deps.accounts.getById(accountId);
    const email = ids.email?.trim().toLowerCase();
    if (!email) return null;
    if (admin) return (await deps.accounts.ensureAccount(email)).account;
    return (await deps.db.select().from(accounts).where(eq(accounts.email, email)).limit(1))[0] ?? null;
  }

  /** Admin, or a Bearer matching one of the addressed account's agent tokens (ungated by backend). */
  async function agentReadAuth(c: Context): Promise<{ ok: true; accountId: string | null } | { ok: false; status: 400 | 401 }> {
    const admin = breakGlassOk(c);
    const ids = { accountId: c.req.query("accountId"), email: c.req.query("email") };
    const acc = await agentAccount(ids, admin);
    if (admin) return { ok: true, accountId: acc?.id ?? null };
    if (!acc) return { ok: false, status: 401 };
    return accountCallers(bearerOf(c), accountBrain(acc)).length ? { ok: true, accountId: acc.id } : { ok: false, status: 401 };
  }

  type InvokeBody = {
    command?: "speak" | "caption" | "face";
    accountId?: string;
    email?: string;
    text?: string;
    card?: string;
    state?: "idle" | "listening" | "thinking" | "talking" | "sleeping" | "error";
  };

  /**
   * Resolve + authorize an inbound speak/caption/face. The Bearer is matched against the
   * addressed account's own Hermes / OpenClaw token or webhook secret; admin break-glass acts
   * as the account's selected backend. `fixed` pins the provider (verified Pipedream HMAC).
   */
  async function authorizeInbound(
    c: Context,
    body: InvokeBody,
    fixed?: AgentProviderId,
  ): Promise<{ ok: true; accountId: string; brain: AccountBrain } | { ok: false; status: 400 | 401 | 403; error: string }> {
    const admin = !fixed && breakGlassOk(c);
    const acc = await agentAccount(body, admin);
    if (!acc) {
      if (!admin) return { ok: false, status: 401, error: "unauthorized" };
      return { ok: false, status: 400, error: body.accountId ? "account_missing" : "account_required" };
    }
    const brain = accountBrain(acc);
    const callers = fixed ? [fixed] : accountCallers(bearerOf(c), brain);
    if (admin && brain.backend !== "buddy") callers.push(brain.backend);
    if (!admin && !callers.length) return { ok: false, status: 401, error: "unauthorized" };
    const denied = inboundGate(brain, callers);
    if (denied) return { ok: false, status: 403, error: denied };
    return { ok: true, accountId: acc.id, brain };
  }

  /** speak / caption / face on live sessions — shared by every inbound alias. */
  async function performInvoke(accountId: string, body: InvokeBody) {
    const command = body.command ?? "speak";
    if (command === "speak") {
      if (!deps.voice) return { status: 503 as const, json: { error: "voice_unavailable" } };
      const text = body.text?.trim();
      if (!text) return { status: 400 as const, json: { error: "text_required" } };
      const buddy = await getBuddyForAccount(deps.db, accountId);
      if (!buddy) return { status: 404 as const, json: { error: "buddy_missing" } };
      const { speakToAccount } = await import("../agents/speakToAccount.js");
      const result = await speakToAccount({
        billing: deps.billing,
        hub: deps.hub,
        voice: deps.voice,
        accountId,
        persona: buddyToPersona(buddy),
        text,
        caption: body.card,
        jobDone: true,
        db: deps.db,
        buddyId: buddy.id,
      });
      return { status: 200 as const, json: result };
    }
    const result = await invokeOpenClawNode(deps.hub, accountId, {
      command,
      accountId,
      email: body.email,
      text: body.text,
      state: body.state,
    });
    return { status: 200 as const, json: result };
  }

  async function handleInbound(
    c: Context,
    body: InvokeBody,
    fixed?: AgentProviderId,
  ) {
    const auth = await authorizeInbound(c, body, fixed);
    if (!auth.ok) return c.json({ error: auth.error }, auth.status);
    if (!body.command && !body.text) return c.json({ error: "command_required" }, 400);
    const out = await performInvoke(auth.accountId, body);
    return c.json(out.json, out.status);
  }

  /** Unified inbound speak / caption / face (ADR 0012) — gated to the selected two-way backend. */
  app.post("/api/agents/invoke", async (c) => {
    const body = await c.req.json<InvokeBody>().catch(() => ({}) as InvokeBody);
    return handleInbound(c, body);
  });

  /** Legacy alias: Hermes notify → invoke speak (+ card caption). */
  app.post("/api/agents/hermes/notify", async (c) => {
    const body = await c.req.json<InvokeBody>().catch(() => ({}) as InvokeBody);
    return handleInbound(c, { ...body, command: "speak" });
  });

  /**
   * Pipedream trigger deliveries → speak / caption / face. Signed with the addressed account's
   * Pipedream webhook secret (x-pd-signature HMAC); admin break-glass also accepted.
   */
  app.post("/api/agents/pipedream/webhook", async (c) => {
    const raw = await c.req.text();
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    const delivery = z.object({
      accountId: z.string().max(128).optional(),
      email: z.string().max(320).optional(),
      command: z.enum(["speak", "caption", "face"]).optional(),
      text: z.string().max(4096).optional(),
      card: z.string().max(4096).optional(),
      state: z.enum(["idle", "listening", "thinking", "talking", "error"]).optional(),
      eventId: z.string().min(1).max(128).optional(),
      issuedAt: z.number().int().optional(),
    }).safeParse(payload);
    if (!delivery.success) return c.json({ error: "invalid_delivery" }, 400);
    const body = delivery.data;
    if (breakGlassOk(c)) return handleInbound(c, body);
    const acc = await agentAccount(body, false);
    const secret = acc ? accountBrain(acc).pipedreamWebhookSecret : null;
    const { verifyPipedreamSignature } = await import("../agents/pipedream.js");
    if (!acc || !secret || !verifyPipedreamSignature(raw, c.req.header("x-pd-signature"), secret)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    const now = Date.now();
    const maxAgeMs = 5 * 60_000;
    if (!body.eventId || body.issuedAt === undefined || now - body.issuedAt >= maxAgeMs || body.issuedAt - now > 30_000) {
      return c.json({ error: "stale_or_missing_delivery" }, 400);
    }
    const denied = inboundGate(accountBrain(acc), ["pipedream"]);
    if (denied) return c.json({ error: denied }, 403);
    if (!body.command && !body.text) return c.json({ error: "command_required" }, 400);
    const { eventId, issuedAt } = body;
    const first = await deps.db.transaction(async tx => {
      await tx.delete(webhookDeliveries).where(lt(webhookDeliveries.expiresAt, new Date(now)));
      return tx.insert(webhookDeliveries)
        .values({ accountId: acc.id, eventId, expiresAt: new Date(issuedAt + maxAgeMs) })
        .onConflictDoNothing()
        .returning({ eventId: webhookDeliveries.eventId });
    });
    if (!first.length) return c.json({ ok: true, duplicate: true });
    return handleInbound(c, { ...body, accountId: acc.id }, "pipedream");
  });

  /** Account agent settings for the web UI. Pair token is shown (needed for plugin install). */
  const agentSettingsJson = (
    brain: AccountBrain,
    extras: { accountId: string; pluginOnline?: { hermes: boolean; openclaw: boolean } } ,
  ) => {
    const coreUrl = deps.env.CORE_URL || deps.env.APP_URL;
    const wsUrl =
      coreUrl
        .replace(/^http/, "ws")
        .replace(/\/$/, "")
        .replace(/\/ws$/, "") + "/ws/agents/plugin";
    return {
      brainBackend: brain.backend,
      brainDirection: brain.direction,
      webhookUrl: brain.webhookUrl,
      webhookSecretSet: Boolean(brain.webhookSecret),
      accountId: extras.accountId,
      coreUrl,
      pluginWsUrl: wsUrl,
      agentPairToken: brain.agentPairToken,
      agentPairTokenSet: Boolean(brain.agentPairToken),
      pluginOnline: extras.pluginOnline ?? { hermes: false, openclaw: false },
      pipedreamClientId: brain.pipedreamClientId,
      pipedreamClientSecretSet: Boolean(brain.pipedreamClientSecret),
      pipedreamProjectId: brain.pipedreamProjectId,
      pipedreamEnvironment: brain.pipedreamEnvironment,
      pipedreamWebhookSecretSet: Boolean(brain.pipedreamWebhookSecret),
      available: { buddy: true, hermes: true, openclaw: true, pipedream: true, webhook: true },
      configured: {
        buddy: true,
        hermes: backendConfigured("hermes", brain),
        openclaw: backendConfigured("openclaw", brain),
        pipedream: backendConfigured("pipedream", brain),
        webhook: Boolean(brain.webhookUrl),
      },
      pluginInstall: {
        hermes: [
          "Extract the plugin source on the Hermes gateway host",
          "mkdir -p ~/.hermes/plugins/yapbuddy && cp -R hermes-yapbuddy/. ~/.hermes/plugins/yapbuddy/",
          "python -m pip install -r hermes-yapbuddy/requirements.txt   # in the Hermes Python environment",
          `export YAPBUDDY_CORE_URL=${coreUrl}`,
          `export YAPBUDDY_ACCOUNT_ID=${extras.accountId}`,
          "export YAPBUDDY_PAIR_TOKEN=<pair token below>",
          "hermes gateway   # enable yapbuddy platform",
        ],
        openclaw: [
          "Extract the plugin source on the OpenClaw gateway host",
          "cd openclaw-yapbuddy && npm ci",
          "package_file=$(npm pack --silent)",
          'openclaw plugins install "npm-pack:./$package_file"',
          "Set channels.yapbuddy.enabled=true",
          `Set channels.yapbuddy.coreUrl=${coreUrl}`,
          `Set channels.yapbuddy.accountId=${extras.accountId}`,
          "Set channels.yapbuddy.pairToken=<pair token below>",
          "openclaw gateway restart",
        ],
      },
    };
  };

  const pluginOnlineFor = (accountId: string) => {
    const hub = deps.pluginSessions;
    return {
      hermes: Boolean(hub?.isOnline(accountId, "hermes")),
      openclaw: Boolean(hub?.isOnline(accountId, "openclaw")),
    };
  };

  /** Signed-in user: account-wide brain backend × direction + per-account connections (never on Stick protocol). */
  app.get("/api/account/agent", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const brain = await getAccountBrain(deps.db, account.id);
    return c.json(agentSettingsJson(brain, { accountId: account.id, pluginOnline: pluginOnlineFor(account.id) }));
  });

  app.patch("/api/account/agent", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const text = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : undefined);
    const secretField = (k: string) =>
      body[k] === undefined ? undefined : typeof body[k] === "string" ? (body[k] as string) : null;
    try {
      const brain = await setAccountBrain(deps.db, account.id, {
        backend: text("brainBackend"),
        direction: text("brainDirection"),
        webhookUrl: text("webhookUrl"),
        webhookSecret: secretField("webhookSecret"),
        rotatePairToken: body.rotatePairToken === true,
        pipedreamClientId: text("pipedreamClientId"),
        pipedreamClientSecret: secretField("pipedreamClientSecret"),
        pipedreamProjectId: text("pipedreamProjectId"),
        pipedreamEnvironment: text("pipedreamEnvironment"),
        pipedreamWebhookSecret: secretField("pipedreamWebhookSecret"),
      });
      if (body.rotatePairToken === true) deps.pluginSessions?.disconnectAccount(account.id);
      else if (body.brainBackend !== undefined || body.brainDirection !== undefined) {
        deps.pluginSessions?.cancelPending(account.id);
      }
      const fresh = await getBuddyForAccount(deps.db, account.id);
      const persona = buddyToPersona(fresh ?? buddy, {
        brainBackend: brain.backend,
        brainDirection: brain.direction,
      });
      deps.hub.fanoutAccount(account.id, { v: PROTOCOL_VERSION, type: "persona.updated", persona });
      return c.json({
        ...agentSettingsJson(brain, { accountId: account.id, pluginOnline: pluginOnlineFor(account.id) }),
        persona,
      });
    } catch (err) {
      if (err instanceof BrainPatchError) return c.json({ error: err.code }, 400);
      throw err;
    }
  });

  /** Reachability probe for Account → Brain Test (saved creds; UI may pass selected backend). */
  app.post("/api/account/agent/test", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const brain = await getAccountBrain(deps.db, account.id);
    const backendParsed = brainBackendSchema.safeParse(body.brainBackend);
    const backend = backendParsed.success ? backendParsed.data : brain.backend;
    const dirParsed = brainDirectionSchema.safeParse(body.brainDirection);
    const direction = backend === "buddy"
      ? "two_way"
      : dirParsed.success
        ? dirParsed.data
        : brain.backend === backend
          ? brain.direction
          : defaultBrainDirection(backend);
    const persona = buddyToPersona(buddy, { brainBackend: backend, brainDirection: direction });
    const { testAccountAgent } = await import("../agents/testAccountAgent.js");
    const result = await testAccountAgent({
      accountId: account.id,
      buddyId: buddy.id,
      brain,
      backend,
      direction,
      persona,
      plugins: deps.pluginSessions ?? null,
      allowPrivateWebhooks: deps.env.WEBHOOK_ALLOW_PRIVATE === "1" ||
        (deps.env.DEPLOY_MODE === "selfhosted" && brain.webhookUrl.trim() === deps.env.HOME_ASSISTANT_WEBHOOK_URL),
      pipedreamMcpUrl: deps.env.PIPEDREAM_MCP_URL,
    });
    return c.json(result);
  });

  /** Pipedream Connect Link (account's own Pipedream project) so the user can authorize apps. */
  app.post("/api/account/pipedream/connect", async (c) => {
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const { account } = await deps.accounts.ensureAccount(email);
    const brain = await getAccountBrain(deps.db, account.id);
    if (!backendConfigured("pipedream", brain)) return c.json({ error: "pipedream_credentials_required" }, 409);
    const { createPipedreamConnectLink } = await import("../agents/pipedream.js");
    try {
      return c.json(
        await createPipedreamConnectLink(
          {
            clientId: brain.pipedreamClientId,
            clientSecret: brain.pipedreamClientSecret ?? "",
            projectId: brain.pipedreamProjectId,
            environment: brain.pipedreamEnvironment,
            mcpUrl: deps.env.PIPEDREAM_MCP_URL,
          },
          account.id,
        ),
      );
    } catch (err) {
      console.warn(JSON.stringify({ msg: "pipedream_connect_link_failed", accountId: account.id, error: String(err) }));
      return c.json({ error: "pipedream_unavailable" }, 502);
    }
  });

  /** Node descriptor: admin, or `?accountId=` + that account's OpenClaw / Hermes token / webhook secret. */
  app.get("/api/agents/openclaw/node", async (c) => {
    const auth = await agentReadAuth(c);
    if (!auth.ok) return c.json({ error: "unauthorized" }, auth.status);
    return c.json(openClawNodeDescriptor(deps.env));
  });

  /** Hermes / OpenClaw: durable user profile from onboarding + memory facts. */
  app.get("/api/agents/profile", async (c) => {
    const auth = await agentReadAuth(c);
    if (!auth.ok) return c.json({ error: "unauthorized" }, auth.status);
    const accountId = auth.accountId;
    if (!accountId) return c.json({ error: "account_required" }, 400);
    const buddy = await getBuddyForAccount(deps.db, accountId);
    if (!buddy) return c.json({ error: "buddy_missing" }, 404);
    const { userProfileFromBuddy } = await import("../services/onboarding.js");
    return c.json({ accountId, buddyId: buddy.id, profile: userProfileFromBuddy(buddy) });
  });

  /** Legacy alias: OpenClaw node invoke → unified invoke. */
  app.post("/api/agents/openclaw/node/invoke", async (c) => {
    const body = await c.req.json<InvokeBody>().catch(() => ({}) as InvokeBody);
    if (!body.command) {
      const auth = await authorizeInbound(c, body);
      if (!auth.ok) return c.json({ error: auth.error }, auth.status);
      return c.json({ error: "command_required" }, 400);
    }
    return handleInbound(c, body);
  });

  /**
   * Desk-only: force a spoken daily check-in (`?force=1` skips idle/gap).
   * Requires ALLOW_DEV_LOGIN=1 or NODE_ENV=development — not available on production self-host/SaaS.
   */
  app.post("/api/dev/proactive", async (c) => {
    const desk =
      deps.env.ALLOW_DEV_LOGIN === "1" || deps.env.NODE_ENV === "development";
    if (!desk) return c.json({ error: "not_found" }, 404);
    const email = await requestEmail(c);
    if (!email) return c.json({ error: "auth_required" }, 401);
    const force = c.req.query("force") === "1";
    const { account, buddy } = await deps.accounts.ensureAccount(email);
    if (!deps.proactive) {
      return c.json({ error: "proactive_unavailable" }, 503);
    }
    const sessions = deps.hub.sessionsForAccount(account.id);
    if (!sessions.length) {
      return c.json({ skipped: true, reason: "offline" });
    }
    const persona = buddyToPersona(buddy);
    const sentToday = await deps.proactive.sentTodayFor(buddy);
    const lastUserAt = await deps.proactive.lastUserTurnAt(buddy.id);
    const lastProactiveAt = buddy.proactiveLastAt ?? null;
    if (
      !force &&
      !shouldSendProactive({
        persona,
        sentToday,
        lastUserAt,
        lastProactiveAt,
        online: true,
      })
    ) {
      return c.json({
        skipped: true,
        reason: "gated",
        sentToday,
        lastUserAt,
        lastProactiveAt,
      });
    }
    const text = await deps.proactive.deliverCheckIn({
      buddy,
      persona,
      sentToday,
      lastUserAt,
      lastProactiveAt,
    });
    return c.json({ text, forced: force });
  });

  app.get("/api/config/public", async (c) => {
    const hostedCapabilities = resolveHostedCapabilities(deps.env);
    const { selfHostLocked, bootstrapRequired } = await import("../auth/selfhost.js");
    const locked = selfHostLocked(deps.env);
    const needsBootstrap = await bootstrapRequired(deps.db, deps.env);
    return c.json({
      deployMode: deps.env.DEPLOY_MODE,
      /** Edge-verified visitor country (Cloudflare), null when unknown. Preselects /buy. */
      country: trustedCountryFromHeaders({
        "cf-ipcountry": c.req.header("cf-ipcountry"),
        "x-yb-geo-edge": c.req.header("x-yb-geo-edge"),
      }),
      hostedCapabilities,
      waitlistMode: hostedCapabilities && deps.env.WAITLIST_MODE === "1",
      plans: hostedCapabilities && deps.env.WAITLIST_MODE === "0" ? plans(deps.env).map(({key, amounts}) => ({key, amounts})) : [],
      appUrl: deps.env.APP_URL,
      coreUrl: deps.env.CORE_URL,
      agents: deps.agents?.status() ?? { hermes: false, openclaw: false },
      auth: {
        magicLink: Boolean(deps.env.SMTP_HOST || deps.env.RESEND_API_KEY) && !needsBootstrap,
        devLogin: deps.env.ALLOW_DEV_LOGIN === "1",
        passwordLogin: locked || deps.env.DEPLOY_MODE === "selfhosted",
        bootstrapRequired: needsBootstrap,
        turnstileSiteKey:
          deps.env.DEPLOY_MODE === "hosted" && deps.env.TURNSTILE_SITE_KEY
            ? deps.env.TURNSTILE_SITE_KEY
            : null,
      },
      telemetry: {
        mode: deps.env.TELEMETRY_MODE,
        logLevel: deps.env.LOG_LEVEL,
      },
      hostedLimits: hostedCapabilities
        ? {
            trialTurns: 0,
            subTurnsMonth: deps.env.HOSTED_SUB_TURNS_MONTH,
            dailyCap: deps.env.HOSTED_DAILY_CAP,
          }
        : null,
    });
  });

  // Only unmatched routes count as scanning. Resource lookups can legitimately return 404.
  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) abuse.record(requestAbuseKey(c), "unknown_route", "http");
    return c.text("404 Not Found", 404);
  });

  return app;
}
