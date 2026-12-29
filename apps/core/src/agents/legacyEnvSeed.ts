import type { Env } from "@yapbuddy/config";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { accounts } from "../db/schema.js";

/**
 * Deprecated self-host bridge: copy legacy HERMES_* / OPENCLAW_* / PIPEDREAM_* Core env into
 * accounts that already selected that backend but have no connection saved. Never overwrites
 * account values; the runtime itself never reads these env vars.
 */
export async function seedLegacyAgentEnv(db: Db, env: Env): Promise<Record<string, number>> {
  const seeded: Record<string, number> = {};
  if (env.HERMES_BASE_URL) {
    const rows = await db
      .update(accounts)
      .set({
        hermesBaseUrl: env.HERMES_BASE_URL,
        hermesApiToken: sql`coalesce(${accounts.hermesApiToken}, ${env.HERMES_API_TOKEN ?? null})`,
      })
      .where(and(eq(accounts.brainBackend, "hermes"), eq(accounts.hermesBaseUrl, "")))
      .returning({ id: accounts.id });
    seeded.hermes = rows.length;
  }
  if (env.OPENCLAW_GATEWAY_URL) {
    const rows = await db
      .update(accounts)
      .set({
        openclawGatewayUrl: env.OPENCLAW_GATEWAY_URL,
        openclawGatewayToken: sql`coalesce(${accounts.openclawGatewayToken}, ${env.OPENCLAW_GATEWAY_TOKEN ?? null})`,
      })
      .where(and(eq(accounts.brainBackend, "openclaw"), eq(accounts.openclawGatewayUrl, "")))
      .returning({ id: accounts.id });
    seeded.openclaw = rows.length;
  }
  if (env.PIPEDREAM_CLIENT_ID && env.PIPEDREAM_CLIENT_SECRET && env.PIPEDREAM_PROJECT_ID) {
    const rows = await db
      .update(accounts)
      .set({
        pipedreamClientId: env.PIPEDREAM_CLIENT_ID,
        pipedreamClientSecret: env.PIPEDREAM_CLIENT_SECRET,
        pipedreamProjectId: env.PIPEDREAM_PROJECT_ID,
        pipedreamEnvironment: env.PIPEDREAM_ENVIRONMENT ?? "development",
        pipedreamWebhookSecret: sql`coalesce(${accounts.pipedreamWebhookSecret}, ${env.PIPEDREAM_WEBHOOK_SECRET ?? null})`,
      })
      .where(and(eq(accounts.brainBackend, "pipedream"), eq(accounts.pipedreamClientId, "")))
      .returning({ id: accounts.id });
    seeded.pipedream = rows.length;
  }
  return seeded;
}
