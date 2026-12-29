-- ADR 0012: account-wide brain backend × direction + per-account speech webhook.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS brain_backend text NOT NULL DEFAULT 'buddy';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS brain_direction text NOT NULL DEFAULT 'two_way';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS webhook_url text NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS webhook_secret text;

-- Legacy brainMode=agent (any buddy on the account) → hermes + two_way.
UPDATE accounts a
SET brain_backend = 'hermes', brain_direction = 'two_way'
WHERE a.brain_backend = 'buddy'
  AND EXISTS (
    SELECT 1 FROM buddies b
    WHERE b.account_id = a.id
      AND b.brain_mode = 'agent'
      AND (a.active_buddy_id IS NULL OR a.active_buddy_id = '' OR b.id = a.active_buddy_id)
  );
