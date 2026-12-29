ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS billing_tier text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS subscription_id text,
  ADD COLUMN IF NOT EXISTS paid_from timestamptz,
  ADD COLUMN IF NOT EXISTS paid_until timestamptz,
  ADD COLUMN IF NOT EXISTS allowance_until timestamptz,
  ADD COLUMN IF NOT EXISTS allowance_limit integer,
  ADD COLUMN IF NOT EXISTS delete_after timestamptz,
  ADD COLUMN IF NOT EXISTS retain_until timestamptz,
  ADD COLUMN IF NOT EXISTS payment_failed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS account_stripe_customer ON accounts(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
