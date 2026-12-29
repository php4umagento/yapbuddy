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
CREATE INDEX IF NOT EXISTS waitlist_signups_updated_at_idx ON waitlist_signups (updated_at DESC);
