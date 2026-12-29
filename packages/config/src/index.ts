import { z } from "zod";
import { resolveHostedCapabilities } from "./hosted.js";
export {
  parseHostedLicense,
  resolveHostedCapabilities,
  YAPBUDDY_HOSTED_LICENSE_PUBKEY_B64,
} from "./hosted.js";

export const envSchema = z.object({
  DEPLOY_MODE: z.enum(["selfhosted", "hosted"]).default("selfhosted"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:8080"),
  CORE_URL: z.string().default("ws://localhost:8080/ws"),
  CORE_PORT: z.coerce.number().default(8081),
  /** Bind address for Core HTTP/WS. Use 0.0.0.0 so Stick can reach the Mac on LAN. */
  CORE_BIND_HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .default("postgres://yapbuddy:yapbuddy@localhost:5432/yapbuddy"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  S3_ENDPOINT: z.string().default("http://localhost:9000"),
  S3_BUCKET: z.string().default("yapbuddy"),
  S3_ACCESS_KEY: z.string().default("yapbuddy"),
  S3_SECRET_KEY: z.string().default("yapbuddysecret"),
  S3_PUBLIC_URL: z.string().default("http://localhost:8080/files"),
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  HOME_ASSISTANT_WEBHOOK_URL: z.string().url().optional(),
  LOCAL_AI_URL: z.string().url().optional(),
  LOCAL_STT_URL: z.string().url().optional(),
  LOCAL_TTS_URL: z.string().url().optional(),
  LOCAL_AI_KEY: z.string().optional(),
  LOCAL_CHAT_MODEL: z.string().optional(),
  LOCAL_STT_MODEL: z.string().optional(),
  LOCAL_TTS_MODEL: z.string().optional(),
  LOCAL_TTS_VOICE: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  DEEPGRAM_API_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  CARTESIA_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Serper.dev key — enables live web_search tool in the voice loop. */
  SERPER_API_KEY: z.string().optional(),
  /**
   * @deprecated Hermes / OpenClaw / Pipedream connections are per-account (Account UI, ADR 0012).
   * When set, Core only copies them once into accounts that already picked that backend with an
   * empty connection (self-host migration). Never used for routing, status or inbound auth.
   */
  HERMES_BASE_URL: z.string().url().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  HERMES_API_TOKEN: z.string().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  OPENCLAW_GATEWAY_URL: z.string().url().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  OPENCLAW_GATEWAY_TOKEN: z.string().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  PIPEDREAM_CLIENT_ID: z.string().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  PIPEDREAM_CLIENT_SECRET: z.string().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  PIPEDREAM_PROJECT_ID: z.string().optional(),
  /** @deprecated see HERMES_BASE_URL. */
  PIPEDREAM_ENVIRONMENT: z.enum(["development", "production"]).default("development"),
  /** @deprecated see HERMES_BASE_URL. */
  PIPEDREAM_WEBHOOK_SECRET: z.string().optional(),
  /** Pipedream remote MCP endpoint (infra; not a credential). Override only for testing. */
  PIPEDREAM_MCP_URL: z.string().url().default("https://remote.mcp.pipedream.net/v3"),
  /** 1 = allow one-way speech webhooks to loopback / private / link-local hosts (lab Compose). */
  WEBHOOK_ALLOW_PRIVATE: z.enum(["0", "1"]).default("0"),
  RESEND_API_KEY: z.string().optional(),
  /** Optional Resend audience id — waitlist contacts synced when set. */
  RESEND_AUDIENCE_ID: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PORTAL_CONFIG_ID: z.string().optional(),
  STRIPE_PRICE_ID: z.string().optional(),
  STRIPE_STANDARD_YEAR: z.string().optional(),
  STRIPE_PLUS_MONTH: z.string().optional(),
  STRIPE_PLUS_YEAR: z.string().optional(),
  /** Cloudflare Turnstile site key (public). Hosted signup widget. */
  TURNSTILE_SITE_KEY: z.string().optional(),
  /** Cloudflare Turnstile secret. Hosted magic-link / desk login verify. */
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /**
   * Ops stdout gate. `error` ≈ failures only. See docs/TELEMETRY.md.
   */
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
  /**
   * 1 = allow transcript/query fields in logs (desk only). Forbidden in production.
   */
  LOG_SPEECH: z.enum(["0", "1"]).default("0"),
  /**
   * Product telemetry ceiling. `off` = no account-linked battery samples / turn ring /
   * account ids on info turn metrics. Hosted: users still must opt in when `basic`.
   * Self-host: admin dial (no per-user consent). Default off.
   */
  TELEMETRY_MODE: z.enum(["off", "basic"]).default("off"),
  /** Reserved — do not wire without TELEMETRY_MODE + consent gates (docs/TELEMETRY.md). */
  SENTRY_DSN: z.string().optional(),
  /** Reserved — same gates as SENTRY_DSN. */
  AXIOM_TOKEN: z.string().optional(),
  MIN_FIRMWARE_VERSION: z.string().optional(),
  /** Backend-only character assignment (see apps/core characters catalog). */
  DEFAULT_CHARACTER_ID: z.string().default("cat_en_gb_male"),
  /** Protects /api/admin/* — break-glass; prefer Better Auth admin role. */
  ADMIN_API_SECRET: z.string().optional(),
  /** Comma-separated emails that become role=admin on first login. */
  ADMIN_EMAILS: z.string().optional(),
  /**
   * Ed25519 license (payload.sig) unlocking Stripe SaaS. See ADR 0009.
   * Local SaaS: use ALLOW_HOSTED_DEV=1 instead.
   */
  YAPBUDDY_HOSTED_LICENSE: z.string().optional(),
  /** Dev-only unlock for DEPLOY_MODE=hosted (NODE_ENV=development). */
  ALLOW_HOSTED_DEV: z.enum(["0", "1"]).optional(),
  /** Keep email-as-token login for local Stick/web bootstrap. */
  ALLOW_DEV_LOGIN: z.enum(["0", "1"]).default("0"), // 1 = trust a plain email header (local desk only)
  /**
   * Self-host: one-time secret to create the single owner account (email+password).
   * Required for POST /api/auth/selfhost/bootstrap when no accounts exist yet.
   * Unused after the owner is created — remove or rotate after setup.
   */
  OWNER_BOOTSTRAP_TOKEN: z.string().min(16).optional(),
  /** 0 = disable proactive cron scheduler. */
  PROACTIVE_SCHEDULER: z.enum(["0", "1"]).default("1"),
  /**
   * 1 = marketing site collects waitlist emails (pre-launch). 0 = open sales: Create account / Subscribe / Where to buy.
   * Read by the web app through /api/config/public.
   */
  WAITLIST_MODE: z.enum(["0", "1"]).default("1"),
  /** Internal QA only. Existing independent profiles fail closed when disabled. */
  INDEPENDENT_VOICE: z.enum(["0", "1"]).default("0"),
  /** 1 = force mock STT/LLM/TTS regardless of API keys. */
  VOICE_MOCK: z.enum(["0", "1"]).default("0"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("YapBuddy <noreply@yapbuddy.local>"),
  /**
   * Inbox for in-app support reports. Falls back to the first ADMIN_EMAILS entry;
   * if neither is set, reports are logged only (still ok for self-host desk).
   */
  SUPPORT_EMAIL: z.string().email().optional(),
  /** Hosted: unused for talk (subscription-only). Kept for schema/compat. */
  HOSTED_TRIAL_TURNS: z.coerce.number().int().positive().default(20),
  /** Hosted: included talk turns per billing month on an active sub. */
  HOSTED_SUB_TURNS_MONTH: z.coerce.number().int().positive().default(300),
  /** Hosted: max talk turns per UTC day (fair-use even on sub). */
  HOSTED_DAILY_CAP: z.coerce.number().int().positive().default(80),
  /** Hosted: warn when remaining/periodLimit drops below (1 - ratio). */
  HOSTED_NEAR_LIMIT_RATIO: z.coerce.number().min(0.5).max(0.99).default(0.8),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${msg}`);
  }
  return parsed.data;
}

/** Production hosted must verify signup with Cloudflare Turnstile. */
export function assertHostedTurnstile(env: Env): void {
  if (env.DEPLOY_MODE !== "hosted" || env.NODE_ENV !== "production") return;
  if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY) {
    throw new Error("hosted production requires TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY");
  }
}

/** Fail closed when hosted SaaS is unlocked — Stripe must be fully configured. */
export function assertHostedBilling(env: Env): void {
  if (env.DEPLOY_MODE === "hosted" && env.NODE_ENV === "production" && !resolveHostedCapabilities(env)) {
    throw new Error("hosted production requires a valid hosted license");
  }
  if (!resolveHostedCapabilities(env)) return;
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE_ID) {
    throw new Error("hosted SaaS requires STRIPE_SECRET_KEY and STRIPE_PRICE_ID");
  }
  if (env.WAITLIST_MODE === "0" && env.NODE_ENV === "production") {
    if (env.VOICE_MOCK === "1" || !env.OPENAI_API_KEY || !(env.RESEND_API_KEY || env.SMTP_HOST)) {
      throw new Error("open hosted sales require voice and transactional email providers");
    }
    const catalog = [env.STRIPE_PRICE_ID, env.STRIPE_STANDARD_YEAR, env.STRIPE_PLUS_MONTH, env.STRIPE_PLUS_YEAR];
    if (!env.STRIPE_PORTAL_CONFIG_ID || catalog.some(p => !p) || new Set(catalog).size !== 4) {
      throw new Error("open hosted sales require four distinct Stripe prices and STRIPE_PORTAL_CONFIG_ID");
    }
  }
  if (!env.STRIPE_WEBHOOK_SECRET) {
    throw new Error(
      "hosted SaaS requires STRIPE_WEBHOOK_SECRET (refuse unsigned webhooks; use pnpm stripe:listen for desk)",
    );
  }
}

/**
 * Dev email-header auth must never ship on production NODE_ENV.
 * Desk/LAN: ALLOW_DEV_LOGIN=1 with NODE_ENV=development only.
 */
export function assertAuthSafety(env: Env): void {
  if (env.NODE_ENV === "production" && env.DEPLOY_MODE === "selfhosted") {
    if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.startsWith("replace-") ||
        env.ADMIN_API_SECRET === "dev-admin-secret-change-me" ||
        env.OWNER_BOOTSTRAP_TOKEN?.startsWith("replace-")) {
      throw new Error("Generate unique self-host secrets before starting Core");
    }
    if (env.LOCAL_AI_URL && (env.OPENAI_API_KEY || env.DEEPGRAM_API_KEY || env.ELEVENLABS_API_KEY)) {
      throw new Error("Remove cloud voice credentials before enabling local AI");
    }
  }
  if (env.ALLOW_DEV_LOGIN === "1" && env.NODE_ENV === "production") {
    throw new Error(
      "ALLOW_DEV_LOGIN=1 is forbidden when NODE_ENV=production (set ALLOW_DEV_LOGIN=0)",
    );
  }
  if (env.LOG_SPEECH === "1" && env.NODE_ENV === "production") {
    throw new Error(
      "LOG_SPEECH=1 is forbidden when NODE_ENV=production (speech text must not hit prod logs)",
    );
  }
}

/** Whether basic product telemetry sinks may run for this account (or deploy). */
export function basicTelemetryAllowed(
  env: Pick<Env, "DEPLOY_MODE" | "TELEMETRY_MODE">,
  opts?: { telemetryConsentedAt?: Date | string | null },
): boolean {
  if (env.TELEMETRY_MODE !== "basic") return false;
  if (env.DEPLOY_MODE === "selfhosted") return true;
  return Boolean(opts?.telemetryConsentedAt);
}
