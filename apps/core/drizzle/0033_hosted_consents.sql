-- Hosted GTM: Terms/Privacy acceptance + first-talk cloud-AI consent.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS legal_accepted_at timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS cloud_ai_consented_at timestamptz;

-- Waitlist one-click unsubscribe.
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS unsubscribe_token text;
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_signups_unsubscribe_token_idx
  ON waitlist_signups (unsubscribe_token)
  WHERE unsubscribe_token IS NOT NULL;
