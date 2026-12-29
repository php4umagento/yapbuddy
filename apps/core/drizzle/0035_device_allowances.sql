ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS monthly_limit integer,
  ADD COLUMN IF NOT EXISTS usage_period text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS monthly_used integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS inactive_since timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS preferred_device text;
