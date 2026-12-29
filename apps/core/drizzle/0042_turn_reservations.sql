-- Short-lived capacity holds. Never store transcripts or audio here.
CREATE TABLE turn_reservations (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_ids text[] NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX turn_reservations_account ON turn_reservations(account_id, expires_at);
