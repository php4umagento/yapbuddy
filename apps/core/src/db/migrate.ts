import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

/** Serializes concurrent runners (parallel test files, two Core boots) on one database. */
const MIGRATE_LOCK_KEY = 7_302_026;

/** Apply bootstrap + drizzle SQL. Used by CLI and gateway integration tests. */
export async function runMigrations(
  url = process.env.DATABASE_URL ?? "postgres://yapbuddy:yapbuddy@localhost:5432/yapbuddy",
): Promise<void> {
  const sql = postgres(url, { max: 1 });
  await sql`SELECT pg_advisory_lock(${MIGRATE_LOCK_KEY})`;
  try {
    await applyAll(sql);
  } finally {
    await sql`SELECT pg_advisory_unlock(${MIGRATE_LOCK_KEY})`.catch(() => undefined);
    await sql.end();
  }
}

async function applyAll(sql: postgres.Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS _migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  // Always ensure base tables exist (CREATE IF NOT EXISTS).
  await bootstrap(sql);

  const dir = join(import.meta.dirname, "../../drizzle");
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  } catch {
    console.log("No drizzle SQL yet — bootstrap only");
    return;
  }
  for (const file of files) {
    const applied = await sql`SELECT id FROM _migrations WHERE id = ${file}`;
    if (applied.length) continue;
    const body = readFileSync(join(dir, file), "utf8");
    await sql.unsafe(body);
    await sql`INSERT INTO _migrations (id) VALUES (${file})`;
    console.log("applied", file);
  }
}

async function main() {
  await runMigrations();
}

async function bootstrap(sql: postgres.Sql) {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS accounts (
      id text PRIMARY KEY,
      email text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      stripe_customer_id text,
      entitlement_active boolean NOT NULL DEFAULT false,
      plan text NOT NULL DEFAULT 'trial',
      turns_used_period integer NOT NULL DEFAULT 0,
      period_start text NOT NULL DEFAULT '',
      turns_used_day integer NOT NULL DEFAULT 0,
      usage_day text NOT NULL DEFAULT '',
      bonus_turns integer NOT NULL DEFAULT 0
    );
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS age_attested_at timestamptz;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS legal_accepted_at timestamptz;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS cloud_ai_consented_at timestamptz;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS telemetry_consented_at timestamptz;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_at timestamptz;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_reason text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS active_buddy_id text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS brain_backend text NOT NULL DEFAULT 'buddy';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS brain_direction text NOT NULL DEFAULT 'two_way';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS webhook_url text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS webhook_secret text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS hermes_base_url text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS hermes_api_token text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS openclaw_gateway_url text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS openclaw_gateway_token text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_client_id text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_client_secret text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_project_id text NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_environment text NOT NULL DEFAULT 'development';
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_webhook_secret text;
    ALTER TABLE accounts ADD COLUMN IF NOT EXISTS agent_pair_token text;
    CREATE TABLE IF NOT EXISTS buddies (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      display_name text NOT NULL,
      animal text NOT NULL,
      gender text NOT NULL DEFAULT 'male',
      tone text NOT NULL,
      speaking_language text NOT NULL,
      voice_provider_voice_id text NOT NULL,
      proactive_per_day integer NOT NULL DEFAULT 2,
      quiet_hours_start text NOT NULL DEFAULT '21:00',
      quiet_hours_end text NOT NULL DEFAULT '07:00',
      quiet_hours_tz text NOT NULL DEFAULT 'Europe/London',
      proactive_sent_day text NOT NULL DEFAULT '',
      proactive_sent_count integer NOT NULL DEFAULT 0,
      proactive_last_at timestamptz,
      memory_brief text NOT NULL DEFAULT '',
      memory_brief_day text NOT NULL DEFAULT '',
      web_search_enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_sent_day text NOT NULL DEFAULT '';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_sent_count integer NOT NULL DEFAULT 0;
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_last_at timestamptz;
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS gender text NOT NULL DEFAULT 'male';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS memory_brief_day text NOT NULL DEFAULT '';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS web_search_enabled boolean NOT NULL DEFAULT true;
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS brain_mode text NOT NULL DEFAULT 'buddy';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS home_city text NOT NULL DEFAULT '';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS pending_proactive boolean NOT NULL DEFAULT false;
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS pending_agent_speak text NOT NULL DEFAULT '';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'needed';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS character_id text NOT NULL DEFAULT '';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS ui_theme text NOT NULL DEFAULT 'classic';
    ALTER TABLE buddies ADD COLUMN IF NOT EXISTS ui_bg text NOT NULL DEFAULT 'black';
    -- Backfill for existing rows is in drizzle/0012_onboarding.sql / 0015_buddy_per_character.sql.

    ALTER TABLE buddies ALTER COLUMN quiet_hours_start SET DEFAULT '21:00';
    ALTER TABLE buddies ALTER COLUMN quiet_hours_end SET DEFAULT '07:00';
    ALTER TABLE buddies ALTER COLUMN quiet_hours_tz SET DEFAULT 'Europe/London';
    -- Rows still on the old untouched default move to the new one.
    UPDATE buddies SET quiet_hours_start = '21:00', quiet_hours_end = '07:00', quiet_hours_tz = 'Europe/London'
      WHERE quiet_hours_start = '22:00' AND quiet_hours_end = '08:00' AND quiet_hours_tz = 'UTC';
    CREATE TABLE IF NOT EXISTS clients (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      kind text NOT NULL,
      name text NOT NULL,
      status text NOT NULL DEFAULT 'active',
      device_token_hash text,
      firmware_version text,
      app_version text,
      last_seen_at timestamptz,
      last_battery_pct integer,
      last_rssi integer,
      push_token text,
      pending_ota boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS hardware_id text;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS ota_success_pending boolean NOT NULL DEFAULT false;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS pending_ota_version text;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS speaker_volume integer NOT NULL DEFAULT 100;
    CREATE INDEX IF NOT EXISTS clients_hardware_id_idx ON clients(hardware_id);
    CREATE TABLE IF NOT EXISTS battery_samples (
      id text PRIMARY KEY,
      client_id text NOT NULL,
      at timestamptz NOT NULL DEFAULT now(),
      pct integer,
      mv integer,
      usb boolean,
      charging boolean,
      uptime_s integer,
      screen_on_s integer,
      event text
    );
    CREATE INDEX IF NOT EXISTS battery_samples_client_at_idx ON battery_samples(client_id, at);
    CREATE UNIQUE INDEX IF NOT EXISTS clients_account_name_idx ON clients(account_id, name);
    CREATE TABLE IF NOT EXISTS pairing_challenges (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      code text NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS memory_turns (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      buddy_id text NOT NULL REFERENCES buddies(id),
      role text NOT NULL,
      text text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS firmware_releases (
      id text PRIMARY KEY,
      version text NOT NULL UNIQUE,
      channel text NOT NULL DEFAULT 'stable',
      sha256 text NOT NULL,
      size integer NOT NULL,
      object_key text NOT NULL,
      min_protocol_version integer NOT NULL DEFAULT 1,
      active boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS vault_secrets (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      key text NOT NULL,
      ciphertext text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES accounts(id),
      plugin_id text NOT NULL,
      summary text NOT NULL,
      details text,
      status text NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      resolved_at timestamptz
    );
    CREATE TABLE IF NOT EXISTS waitlist_signups (
      id text PRIMARY KEY,
      email text NOT NULL UNIQUE,
      interests text NOT NULL DEFAULT '',
      source text NOT NULL DEFAULT '',
      source_other text NOT NULL DEFAULT '',
      locale text NOT NULL DEFAULT 'en',
      consented_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS age_attested_at timestamptz;
    ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS unsubscribe_token text;
    ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;
    CREATE INDEX IF NOT EXISTS waitlist_signups_updated_at_idx ON waitlist_signups (updated_at DESC);
    ALTER TABLE firmware_releases ADD COLUMN IF NOT EXISTS ed25519_sig text;
  `);
  const missingTokens = await sql<{ id: string }[]>`
    SELECT id FROM waitlist_signups WHERE unsubscribe_token IS NULL OR unsubscribe_token = ''
  `;
  for (const row of missingTokens) {
    await sql`
      UPDATE waitlist_signups
      SET unsubscribe_token = ${randomBytes(24).toString("hex")}
      WHERE id = ${row.id} AND (unsubscribe_token IS NULL OR unsubscribe_token = '')
    `;
  }
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS waitlist_signups_unsubscribe_token_idx
      ON waitlist_signups (unsubscribe_token)
      WHERE unsubscribe_token IS NOT NULL
  `;
  await sql`INSERT INTO _migrations (id) VALUES ('bootstrap.sql') ON CONFLICT DO NOTHING`;
  console.log("bootstrap schema applied");
}

// CLI only (`pnpm db:migrate`) — importing runMigrations must not start a second run.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
