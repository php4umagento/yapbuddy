-- Soft-close accounts (fraud / ops). Talk + Stripe funnel blocked while set.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS closed_reason text NOT NULL DEFAULT '';
