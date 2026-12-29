-- Multi-device OTA: releases and clients carry a hardware SKU slug (firmware/products.json).
-- Existing rows are all M5StickS3.
ALTER TABLE firmware_releases ADD COLUMN IF NOT EXISTS device_model text NOT NULL DEFAULT 'stick-s3';
ALTER TABLE firmware_releases DROP CONSTRAINT IF EXISTS firmware_releases_version_key;
DROP INDEX IF EXISTS firmware_releases_version_key;
CREATE UNIQUE INDEX IF NOT EXISTS firmware_releases_model_version_idx
  ON firmware_releases (device_model, version);
CREATE INDEX IF NOT EXISTS firmware_releases_model_channel_active_idx
  ON firmware_releases (device_model, channel, active);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS device_model text;
