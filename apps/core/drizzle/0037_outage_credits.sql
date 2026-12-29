CREATE TABLE IF NOT EXISTS outage_credits (
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  incident_id text NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  turns integer NOT NULL CHECK(turns > 0),
  PRIMARY KEY (account_id, incident_id)
);
