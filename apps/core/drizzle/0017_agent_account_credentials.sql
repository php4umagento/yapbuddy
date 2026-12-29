-- ADR 0012: Hermes / OpenClaw / Pipedream connections are per-account (Account UI), not Core env.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS hermes_base_url text NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS hermes_api_token text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS openclaw_gateway_url text NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS openclaw_gateway_token text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_client_id text NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_client_secret text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_project_id text NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_environment text NOT NULL DEFAULT 'development';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS pipedream_webhook_secret text;
