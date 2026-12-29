CREATE TABLE IF NOT EXISTS outage_incidents (
  id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  scope text NOT NULL CHECK (scope IN ('selected_accounts', 'all_paid_accounts')),
  CHECK (started_at < ended_at)
);

-- Existing grants were submitted using explicit account lists. Keep the ledger intact.
INSERT INTO outage_incidents (id, started_at, ended_at, scope)
SELECT DISTINCT ON (incident_id) incident_id, started_at, ended_at, 'selected_accounts'
FROM outage_credits
ORDER BY incident_id, started_at, ended_at
ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS outage_credits_incident_idx ON outage_credits (incident_id);
