-- ADR 0011: 17+ attestation on signup / purchase.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS age_attested_at timestamptz;
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS age_attested_at timestamptz;
