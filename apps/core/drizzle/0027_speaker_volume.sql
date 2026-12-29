-- Per-Stick speaker loudness (0–100). Applied by Core on Stick downlink audio.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS speaker_volume integer NOT NULL DEFAULT 100;
