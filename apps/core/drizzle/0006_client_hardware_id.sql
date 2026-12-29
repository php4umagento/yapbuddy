ALTER TABLE clients ADD COLUMN IF NOT EXISTS hardware_id text;
CREATE INDEX IF NOT EXISTS clients_hardware_id_idx ON clients(hardware_id);
