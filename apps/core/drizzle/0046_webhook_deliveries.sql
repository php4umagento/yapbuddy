CREATE TABLE IF NOT EXISTS webhook_deliveries (
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, event_id)
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_expires_idx ON webhook_deliveries(expires_at);
