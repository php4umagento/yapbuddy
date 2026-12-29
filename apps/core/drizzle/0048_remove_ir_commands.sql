-- Remove learned remotes and queued playback for the retired IR feature.
-- The previous Core still queries this table during blue-green deploys and rollbacks.
DELETE FROM ir_commands;
DELETE FROM device_intents WHERE kind = 'ir.blast';
