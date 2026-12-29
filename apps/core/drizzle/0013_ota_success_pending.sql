-- After OTA reboot, buddy speaks success once on next welcome.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS ota_success_pending boolean NOT NULL DEFAULT false;
