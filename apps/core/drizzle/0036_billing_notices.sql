CREATE TABLE IF NOT EXISTS billing_notices (
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  notice_key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id, notice_key)
);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS failed_payment_cancellation boolean NOT NULL DEFAULT false;
