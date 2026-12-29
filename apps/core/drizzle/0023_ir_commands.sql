-- Stick IR learn/replay slots (max 5 per Stick). Web Devices is the only UI.
CREATE TABLE IF NOT EXISTS ir_commands (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  client_id text NOT NULL REFERENCES clients(id),
  slot integer NOT NULL,
  name text NOT NULL DEFAULT '',
  carrier_hz integer NOT NULL DEFAULT 38000,
  raw_marks jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ir_commands_slot_range CHECK (slot >= 0 AND slot < 5),
  CONSTRAINT ir_commands_client_slot UNIQUE (client_id, slot)
);

CREATE INDEX IF NOT EXISTS ir_commands_account_idx ON ir_commands (account_id);
CREATE INDEX IF NOT EXISTS ir_commands_client_idx ON ir_commands (client_id);
