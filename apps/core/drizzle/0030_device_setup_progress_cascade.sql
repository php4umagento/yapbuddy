-- Harden setup-progress FKs so account purge / client revoke cannot brick Core boot.
ALTER TABLE device_setup_progress DROP CONSTRAINT IF EXISTS device_setup_progress_account_id_fkey;
ALTER TABLE device_setup_progress
  ADD CONSTRAINT device_setup_progress_account_id_fkey
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE device_setup_progress DROP CONSTRAINT IF EXISTS device_setup_progress_client_id_fkey;
ALTER TABLE device_setup_progress
  ADD CONSTRAINT device_setup_progress_client_id_fkey
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
