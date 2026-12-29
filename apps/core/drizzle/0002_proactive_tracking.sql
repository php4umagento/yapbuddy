ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_sent_day text NOT NULL DEFAULT '';
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_sent_count integer NOT NULL DEFAULT 0;
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS proactive_last_at timestamptz;
