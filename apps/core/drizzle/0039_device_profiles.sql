-- Deliberately outside buddies and memory_turns. Account queries must never
-- select a private character via the shared default-buddy fallback.
CREATE TABLE device_profiles (
  client_id text PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  id text NOT NULL UNIQUE,
  character_id text NOT NULL,
  tone text NOT NULL,
  consented_at timestamptz,
  history jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(history) = 'array')
);

-- Covers individual removal, bulk revocation and the 90-day expiry job.
-- Re-pairing a retained device starts fresh but must not silently enable sharing.
CREATE FUNCTION reset_device_profile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'revoked' OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    DELETE FROM device_profiles WHERE client_id = NEW.id;
  ELSIF NEW.device_token_hash IS DISTINCT FROM OLD.device_token_hash THEN
    UPDATE device_profiles SET id = gen_random_uuid()::text,
      consented_at = NULL, history = '[]'::jsonb WHERE client_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER reset_device_profile_after_change
AFTER UPDATE OF status, account_id, device_token_hash ON clients
FOR EACH ROW EXECUTE FUNCTION reset_device_profile();
