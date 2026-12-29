-- Single-owner installation settings. No provider credentials in plaintext.
CREATE TABLE IF NOT EXISTS selfhost_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  encrypted_keys text,
  used_bootstrap text,
  paused boolean NOT NULL DEFAULT false,
  daily_limit integer NOT NULL DEFAULT 0,
  monthly_limit integer NOT NULL DEFAULT 0,
  day_start date,
  month_start date,
  day_used integer NOT NULL DEFAULT 0,
  month_used integer NOT NULL DEFAULT 0
);
