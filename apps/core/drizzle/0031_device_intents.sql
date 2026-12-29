-- Durable Stick intents: enqueue while offline, drain on session.hello (Phase C1).
CREATE TABLE IF NOT EXISTS device_intents (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind text NOT NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  delivered_at timestamptz,
  done_at timestamptz,
  ok boolean,
  result text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS device_intents_pending_client_idx
  ON device_intents (client_id, created_at)
  WHERE done_at IS NULL;
