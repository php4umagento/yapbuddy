-- Flash/setup wizard progress — survives browser/device changes (Phase B3).
CREATE TABLE IF NOT EXISTS device_setup_progress (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  hardware_id text NOT NULL,
  client_id text REFERENCES clients(id) ON DELETE SET NULL,
  steps jsonb NOT NULL DEFAULT '{}'::jsonb,
  done boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS device_setup_progress_account_hw_idx
  ON device_setup_progress (account_id, hardware_id);

-- If the table was created earlier without CASCADE (dev/test), harden FKs.
DO $$
BEGIN
  ALTER TABLE device_setup_progress DROP CONSTRAINT IF EXISTS device_setup_progress_account_id_fkey;
  ALTER TABLE device_setup_progress
    ADD CONSTRAINT device_setup_progress_account_id_fkey
    FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
  ALTER TABLE device_setup_progress DROP CONSTRAINT IF EXISTS device_setup_progress_client_id_fkey;
  ALTER TABLE device_setup_progress
    ADD CONSTRAINT device_setup_progress_client_id_fkey
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;
