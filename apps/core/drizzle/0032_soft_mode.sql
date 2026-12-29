-- Soft / household mode (ADR 0014): PG replies without child accounts.
ALTER TABLE buddies ADD COLUMN IF NOT EXISTS soft_mode boolean NOT NULL DEFAULT false;
